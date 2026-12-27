import { Hono } from 'hono';
import { z } from 'zod';

import {
  IMPORTED_SAVE_MAX_BYTES,
  SAVES_ROUTE,
  sameImportedSaveCompatibility,
  StableIdSchema,
  unpackImportedSave,
  type ImportedSave,
  type Principal,
} from '@ogm/contracts';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { resolveBranch } from '../design/store.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';
import { LeaseHeld, LeaseMismatch, acquirePlayLease, assertPlayLease, heartbeatPlayLease } from './lease.js';
import { decodeImportedGzip, encodeImportedGzip, isImportedGzip } from './imported-gzip.js';
import { acquireImportedSavePermit } from './imported-permits.js';
import { readSaveBody } from './read-save-body.js';
import { deriveSaveStatus } from './status.js';
import {
  SaveNotFound,
  SaveQuotaExceeded,
  StaleRevision,
  getSaveRevision,
  KeepLimitReached,
  keepSaveRevision,
  listSaveRevisionSummaries,
  findSaveReplay,
  listSaveSlots,
  putSaveRevision,
  type SaveSlotId,
} from './store.js';

export const prefix = '/api/v1';

const MAX_SAVE_BYTES = 512 * 1024;
const MAX_IMPORTED_COMPRESSED_BYTES = IMPORTED_SAVE_MAX_BYTES + 128 * 1024;
const IMPORTED_FORMAT = 'ogm-imported-v1';
const slotSchema = z.enum(['auto', '1', '2', '3']);
const reasonSchema = z.enum(['pause', 'checkpoint', 'interval', 'hidden', 'manual', 'migration', 'update']);
/** The web player lists without `schema` (it learns the game's save schema only when the game saves). */
const listQuery = z.object({
  schema: z.coerce.number().int().nonnegative().optional(),
  migratesFrom: z.coerce.number().int().nonnegative().optional(),
  historyFor: slotSchema.optional(),
});
const revisionQuery = z.object({ revision: z.coerce.number().int().positive().optional() });
const leaseBody = z
  .object({ deviceId: StableIdSchema, tabId: StableIdSchema, takeover: z.boolean().optional().default(false) })
  .strict();
const heartbeatBody = leaseBody.omit({ takeover: true });
// Keeping is rare (Start over on an unreadable save); a burst means a loop or abuse.
const keepLimiters = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();
function allowKeep(deps: AppDeps, key: string): boolean {
  const limiter = keepLimiters.get(deps) ?? createRateLimiter(20, 60_000);
  keepLimiters.set(deps, limiter);
  return limiter(key);
}

function routeParam(c: Parameters<typeof requirePrincipal>[0], name: string): string {
  const value = c.req.param(name);
  if (!value) throw new HttpError(400, 'invalid_request');
  return value;
}

function slotParam(c: Parameters<typeof requirePrincipal>[0]): SaveSlotId {
  const parsed = slotSchema.safeParse(routeParam(c, 'slotId'));
  if (!parsed.success) throw new HttpError(404, 'save_slot_not_found');
  return parsed.data;
}

function playableGame(c: Parameters<typeof requirePrincipal>[0]): {
  principal: Extract<Principal, { kind: 'user' }>;
  gameId: string;
} {
  c.header('Cache-Control', 'private, no-store');
  const principal = requirePrincipal(c, ['user']);
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== principal.userId)
    throw new HttpError(409, 'save_account_changed');
  const game = findVisibleGame(c.get('deps').db, routeParam(c, 'gameId'), actorFromPrincipal(principal));
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'game.play', {
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(c.get('deps').db, game.id, principal.userId),
      gameAccess: getGameAccess(c.get('deps').db, game.id, principal.userId),
    }),
  );
  return { principal, gameId: game.id };
}

function requireSaveUser(
  c: Parameters<typeof requirePrincipal>[0],
  principal: Extract<Principal, { kind: 'user' }>,
): void {
  const saveUser = c.req.header('x-save-user');
  if (saveUser !== undefined && saveUser !== principal.userId) throw new HttpError(403, 'save_user_mismatch');
}

function requiredHeader(c: Parameters<typeof requirePrincipal>[0], name: string): string {
  const value = c.req.header(name)?.trim();
  if (!value) throw new HttpError(422, 'invalid_save', undefined, { header: name });
  return value;
}

function nonnegativeHeader(c: Parameters<typeof requirePrincipal>[0], name: string): number {
  const value = requiredHeader(c, name);
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number)) {
    throw new HttpError(422, 'invalid_save', undefined, { header: name });
  }
  return number;
}

function stableHeader(c: Parameters<typeof requirePrincipal>[0], name: string): string {
  const value = requiredHeader(c, name);
  if (!StableIdSchema.safeParse(value).success) throw new HttpError(422, 'invalid_save', undefined, { header: name });
  return value;
}

/** The SDK sends a branch id; the web player knows only `main` by name, as in its design routes. */
function branchHeader(c: Parameters<typeof requirePrincipal>[0], gameId: string): string {
  if (c.req.header('x-save-branch')?.trim() === 'main') return resolveBranch(c.get('deps').sqlite, gameId, 'main').id;
  return stableHeader(c, 'x-save-branch');
}

function optionalStableHeader(c: Parameters<typeof requirePrincipal>[0], name: string): string | undefined {
  const value = c.req.header(name)?.trim();
  if (!value) return undefined;
  if (!StableIdSchema.safeParse(value).success) throw new HttpError(422, 'invalid_save', undefined, { header: name });
  return value;
}

function idempotencyKey(c: Parameters<typeof requirePrincipal>[0]): { deviceId: string; clientSeq: number } {
  const value = requiredHeader(c, 'idempotency-key');
  const separator = value.lastIndexOf(':');
  const deviceId = value.slice(0, separator);
  const sequence = value.slice(separator + 1);
  const clientSeq = Number(sequence);
  if (
    separator < 1 ||
    !StableIdSchema.safeParse(deviceId).success ||
    !/^\d+$/.test(sequence) ||
    !Number.isSafeInteger(clientSeq)
  ) {
    throw new HttpError(422, 'invalid_save', undefined, { header: 'idempotency-key' });
  }
  return { deviceId, clientSeq };
}

const saves = new Hono<ApiBindings>();

saves.get('/', (c) => {
  const { principal, gameId } = playableGame(c);
  requireSaveUser(c, principal);
  const query = parseQuery(c, listQuery);
  // Recovery lists exact revisions for the running branch without changing the upload head.
  const branchId = c.req.header('x-save-branch') === undefined ? undefined : branchHeader(c, gameId);
  const { sqlite } = c.get('deps');
  const slots = listSaveSlots(sqlite, principal.userId, gameId, branchId).map(({ headSchema, ...slot }) => {
    const schema = query.schema ?? headSchema;
    const revisions = listSaveRevisionSummaries(sqlite, principal.userId, gameId, slot.slotId, {
      branchId,
      previews:
        query.historyFor === slot.slotId
          ? { before: slot.headRevision, schema, migratesFrom: query.migratesFrom }
          : undefined,
    });
    return {
      ...slot,
      releaseVersion: revisions.find((revision) => revision.revision === slot.headRevision)?.releaseVersion,
      status: deriveSaveStatus(headSchema, schema, query.migratesFrom),
      // The SDK consumes the revision numbers from this existing field.
      olderCompatible: revisions.filter((revision) => revision.saveSchemaVersion <= schema).map((row) => row.revision),
      earlierRevisions: revisions.flatMap(({ saveSchemaVersion, ...revision }) => {
        const status = deriveSaveStatus(saveSchemaVersion, schema, query.migratesFrom);
        return revision.revision < slot.headRevision &&
          (branchId !== undefined || status === 'ok' || status === 'needs_migration')
          ? [{ ...revision, status }]
          : [];
      }),
    };
  });
  return c.json({ slots });
});

saves.get('/:slotId', (c) => {
  const { principal, gameId } = playableGame(c);
  requireSaveUser(c, principal);
  const query = parseQuery(c, revisionQuery);
  try {
    const revision = getSaveRevision(c.get('deps').sqlite, principal.userId, gameId, slotParam(c), query.revision);
    const imported = isImportedGzip(revision.payload);
    if (imported && c.req.header('x-save-branch') && branchHeader(c, gameId) !== revision.branchId)
      throw new HttpError(409, 'save_branch_mismatch');
    c.header('content-type', 'application/octet-stream');
    c.header('content-encoding', 'gzip');
    c.header('x-save-schema', String(revision.saveSchemaVersion));
    c.header('x-save-revision', String(revision.revision));
    c.header('x-save-branch', revision.branchId);
    c.header('x-save-build', revision.buildId);
    if (imported) c.header('x-save-format', IMPORTED_FORMAT);
    if (revision.releaseId) c.header('x-save-release', revision.releaseId);
    if (revision.migratedFromRevision !== undefined) {
      c.header('x-save-migrated-from', String(revision.migratedFromRevision));
    }
    const bytes = revision.payload.buffer.slice(
      revision.payload.byteOffset,
      revision.payload.byteOffset + revision.payload.byteLength,
    ) as ArrayBuffer;
    return c.body(bytes);
  } catch (error) {
    if (error instanceof SaveNotFound) throw new HttpError(404, 'save_not_found');
    throw error;
  }
});

async function validateSavePayload(
  payload: Uint8Array,
  format: string | undefined,
  saveSchemaVersion: number,
): Promise<{ payload: Uint8Array; imported?: ImportedSave }> {
  let imported: ImportedSave | undefined;
  if (format === IMPORTED_FORMAT) {
    try {
      const bytes = await decodeImportedGzip(payload);
      imported = await unpackImportedSave(bytes);
      if (imported.saveSchemaVersion !== saveSchemaVersion) throw new Error('save schema mismatch');
      payload = await encodeImportedGzip(bytes);
    } catch {
      throw new HttpError(422, 'invalid_save');
    }
  } else if (isImportedGzip(payload)) {
    // The stored marker is server-owned and must always identify a validated bundle.
    throw new HttpError(422, 'invalid_save');
  }
  return { payload, imported };
}

/** A migration source must be a retained revision owned by this player in this exact slot. */
function requireMigrationSource(
  c: Parameters<typeof requirePrincipal>[0],
  userId: string,
  gameId: string,
  slotId: SaveSlotId,
  revision: number | undefined,
): void {
  if (revision === undefined) return;
  const source = c
    .get('deps')
    .sqlite.prepare<[string, string, SaveSlotId, number], { present: number }>(
      'SELECT 1 AS present FROM save_revisions WHERE user_id = ? AND game_id = ? AND slot_id = ? AND revision = ?',
    )
    .get(userId, gameId, slotId, revision);
  if (!source) throw new HttpError(422, 'invalid_save', undefined, { header: 'x-save-migrated-from' });
}

saves.put('/:slotId', async (c) => {
  const { principal, gameId } = playableGame(c);
  // A queued upload must not be replayed under a later browser login.
  requireSaveUser(c, principal);
  const slotId = slotParam(c);
  const format = c.req.header('x-save-format');
  if (format !== undefined && format !== IMPORTED_FORMAT) throw new HttpError(422, 'invalid_save');
  const maxBytes = format === IMPORTED_FORMAT ? MAX_IMPORTED_COMPRESSED_BYTES : MAX_SAVE_BYTES;
  const length = c.req.header('content-length');
  if (length && Number(length) > maxBytes) return c.json({ error: 'payload_too_large' }, 413);
  if (c.req.header('content-type')?.split(';', 1)[0] !== 'application/octet-stream') {
    throw new HttpError(422, 'invalid_save', undefined, { header: 'content-type' });
  }
  if (c.req.header('content-encoding')?.toLowerCase() !== 'gzip') {
    throw new HttpError(422, 'invalid_save', undefined, { header: 'content-encoding' });
  }

  const key = idempotencyKey(c);
  try {
    assertPlayLease(c.get('deps').sqlite, { userId: principal.userId, gameId, deviceId: key.deviceId });
  } catch (error) {
    if (error instanceof LeaseMismatch) return c.json({ heldBy: error.heldBy }, 423);
    throw error;
  }
  const release = acquireImportedSavePermit(c.get('deps'), principal.userId);
  if (!release) return c.json({ error: 'save_busy' }, 429);
  try {
    const bytes = await readSaveBody(c.req.raw, maxBytes);
    const saveSchemaVersion = nonnegativeHeader(c, 'x-save-schema');
    const branchId = branchHeader(c, gameId);
    const { payload, imported } = await validateSavePayload(bytes, format, saveSchemaVersion);
    const reason = reasonSchema.safeParse(requiredHeader(c, 'x-save-reason'));
    if (!reason.success) throw new HttpError(422, 'invalid_save', undefined, { header: 'x-save-reason' });
    const migratedFrom = c.req.header('x-save-migrated-from');
    const migratedFromRevision = migratedFrom === undefined ? undefined : Number(migratedFrom);
    if (migratedFrom !== undefined && (!/^\d+$/.test(migratedFrom) || !Number.isSafeInteger(migratedFromRevision))) {
      throw new HttpError(422, 'invalid_save', undefined, { header: 'x-save-migrated-from' });
    }

    try {
      const replayInput = { userId: principal.userId, gameId, slotId, ...key };
      const replay = findSaveReplay(c.get('deps').sqlite, replayInput);
      if (replay !== undefined) return c.json({ revision: replay });
      let head: ReturnType<typeof getSaveRevision> | undefined;
      try {
        head = getSaveRevision(c.get('deps').sqlite, principal.userId, gameId, slotId);
      } catch (error) {
        if (!(error instanceof SaveNotFound)) throw error;
      }
      if (head) {
        let previous: ImportedSave | undefined;
        let replacesUnreadable = false;
        if (isImportedGzip(head.payload)) {
          try {
            previous = await unpackImportedSave(await decodeImportedGzip(head.payload));
          } catch {
            /*
             * Start over (#4310): the player's explicit choice names the head they saw. It is the only upload that
             * may replace an unreadable head, and never one of another branch or of a newer save schema.
             */
            replacesUnreadable =
              !!imported &&
              reason.data !== 'migration' &&
              migratedFromRevision === head.revision &&
              nonnegativeHeader(c, 'if-match') === head.revision &&
              head.branchId === branchId &&
              head.saveSchemaVersion <= saveSchemaVersion;
            if (!replacesUnreadable) throw new HttpError(422, 'invalid_save');
          }
        }
        const incompatible =
          (!replacesUnreadable && Boolean(previous) !== Boolean(imported)) ||
          (!!previous &&
            !!imported &&
            (head.branchId !== branchId ||
              !sameImportedSaveCompatibility(previous.compatibility, imported.compatibility)));
        const migration = reason.data === 'migration' && migratedFromRevision !== undefined;
        if (incompatible && !migration) {
          const laterReplay = findSaveReplay(c.get('deps').sqlite, replayInput);
          if (laterReplay !== undefined) return c.json({ revision: laterReplay });
          throw new StaleRevision(head.revision);
        }
      }
      requireMigrationSource(c, principal.userId, gameId, slotId, migratedFromRevision);
      const result = putSaveRevision(c.get('deps').sqlite, {
        userId: principal.userId,
        gameId,
        slotId,
        ifMatch: nonnegativeHeader(c, 'if-match'),
        payload,
        branchId,
        buildId: stableHeader(c, 'x-save-build'),
        releaseId: optionalStableHeader(c, 'x-save-release'),
        saveSchemaVersion,
        deviceId: key.deviceId,
        clientSeq: key.clientSeq,
        reason: reason.data,
        label: c.req.header('x-save-label')?.slice(0, 80),
        migratedFromRevision,
      });
      return c.json({ revision: result.revision });
    } catch (error) {
      if (error instanceof LeaseMismatch) return c.json({ heldBy: error.heldBy }, 423);
      if (error instanceof StaleRevision) return c.json({ headRevision: error.headRevision }, 409);
      if (error instanceof SaveQuotaExceeded) return c.json({ error: 'save_quota_exceeded' }, 413);
      throw error;
    }
  } finally {
    release?.();
  }
});

/** Keep a revision for good before any new save names it: an unreadable save the player started over from (#4326). */
saves.post('/:slotId/revisions/:revision/keep', (c) => {
  const { principal, gameId } = playableGame(c);
  requireSaveUser(c, principal);
  const slotId = slotParam(c);
  const revision = z.coerce.number().int().positive().safeParse(routeParam(c, 'revision'));
  if (!revision.success) throw new HttpError(404, 'save_not_found');
  if (!allowKeep(c.get('deps'), `${principal.userId}:${gameId}`)) throw new HttpError(429, 'rate_limited');
  try {
    keepSaveRevision(c.get('deps').sqlite, principal.userId, gameId, slotId, revision.data);
  } catch (error) {
    if (error instanceof SaveNotFound) throw new HttpError(404, 'save_not_found');
    if (error instanceof KeepLimitReached) throw new HttpError(409, 'save_keep_limit');
    throw error;
  }
  return c.json({ revision: revision.data, kept: true });
});

saves.post('/lease', async (c) => {
  const { principal, gameId } = playableGame(c);
  requireSaveUser(c, principal);
  const body = await parseBody(c, leaseBody);
  try {
    return c.json(
      acquirePlayLease(
        c.get('deps').sqlite,
        { userId: principal.userId, gameId, ...body },
        { takeover: body.takeover },
      ),
    );
  } catch (error) {
    if (error instanceof LeaseHeld) return c.json({ heldBy: error.heldBy }, 409);
    throw error;
  }
});

saves.post('/lease/heartbeat', async (c) => {
  const { principal, gameId } = playableGame(c);
  requireSaveUser(c, principal);
  const body = await parseBody(c, heartbeatBody);
  try {
    return c.json(heartbeatPlayLease(c.get('deps').sqlite, { userId: principal.userId, gameId, ...body }));
  } catch (error) {
    if (error instanceof LeaseMismatch) return c.json({ heldBy: error.heldBy }, 423);
    throw error;
  }
});

const routes = new Hono<ApiBindings>();
routes.route(SAVES_ROUTE, saves);
/** Pre-#281 path that released game builds still call; remove after one release. */
routes.route('/saves/:gameId', saves);

export default routes;
