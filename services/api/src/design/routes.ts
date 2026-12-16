import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import { loadEnv } from '@ogm/config';
import {
  controlDeclSchema,
  OverrideKeySchema,
  OverrideEntrySchema,
  EntityOverrideSchema,
  StableIdSchema,
  TransactionSchema,
  type ControlDecl,
  type DesignDoc,
  type EditorCommand,
  type Principal,
  type Transaction,
} from '@ogm/contracts';
import { canonical, fold, PatchTooLargeError, reduce, validateCommands, validatePatches } from '@ogm/design-log';
import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { HttpCommitClient } from '../releases/commit-client.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { findVisibleGame, getGameAccess, hasGameGrant, type GameRow } from '../games/games.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { FsBaseDocSource, type BaseDocSource, withBuildWasmRuntime } from './base-doc.js';
import { acquireLease, assertLeaseForWrite, heartbeatLease, LeaseMismatch, releaseLease } from './lease.js';
import {
  AnswerConflict,
  answerReport,
  BuildNotTested,
  getReport,
  ManifestInvalid,
  switchBranchBuild,
  effectiveTransactions,
} from './reapply.js';
import {
  createSlotAssetLocker,
  patchedSlotAssets,
  rawSlotValue,
  sameSlotValue,
  slotAssetIds,
  type AssetSlot,
  type SlotAssetLocker,
} from './slot-assets.js';
import { snapshotAt } from './snapshot.js';
import { inverseCommandsForControls } from './inverse-commands.js';
import { publishedSnapshotForPlay, publishedSnapshotWithRelease } from './published-snapshot.js';
import { capturedSnapshotDesign, isPlayableSnapshotBuild } from '../snapshots/playable-build.js';
import { issueSnapshotPermit } from '../snapshots/permit.js';
import {
  appendTransaction,
  BranchArchived,
  BranchNotFound,
  findTransaction,
  readTransactions,
  readChain,
  resolveBranch,
  StaleBaseRev,
} from './store.js';
import { createDesignStreamHub, formatTransactionFrame, type DesignStreamHub } from './stream.js';

export const prefix = '/api/v1';

type DesignRuntime = { source: BaseDocSource; stream: DesignStreamHub; lockSlotAssets: SlotAssetLocker };
const runtimes = new WeakMap<AppDeps, DesignRuntime>();

const leaseBody = z.object({ sessionId: z.string().trim().min(1).max(200) }).strict();
const fencedLeaseBody = leaseBody.extend({ token: z.number().int().positive() }).strict();
const transactionsQuery = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  format: z.literal('json').optional(),
});
const designQuery = z.object({
  rev: z.union([z.literal('head'), z.coerce.number().int().nonnegative()]).optional(),
});
const transactionBody = TransactionSchema.omit({ id: true, rev: true, createdAt: true })
  .partial({ gameId: true, branchId: true, actor: true })
  .extend({ sessionId: z.string().trim().min(1).max(200).optional() });
const answerBody = fencedLeaseBody
  .extend({
    answers: z
      .array(
        z
          .object({
            key: OverrideKeySchema,
            choice: z.enum(['use_allowed', 'keep_mine', 'discard', 'use_builder']),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();
const switchBody = fencedLeaseBody.extend({ buildId: StableIdSchema }).strict();

export function setup(deps: AppDeps): void {
  if (!runtimes.has(deps)) {
    const env = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: false } });
    runtimes.set(deps, {
      source: new FsBaseDocSource(deps.config.gamesRoot),
      stream: createDesignStreamHub(),
      lockSlotAssets: createSlotAssetLocker({
        assetsRoot: env.OGM_ASSETS_ROOT,
        commit: () => new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken),
        log: deps.log,
      }),
    });
  }
}

export function getDesignRuntime(deps: AppDeps): DesignRuntime {
  const runtime = runtimes.get(deps);
  if (!runtime) throw new Error('design context was not set up');
  return runtime;
}

function routeParam(c: Parameters<typeof requirePrincipal>[0], name: string): string {
  const value = c.req.param(name);
  if (!value) throw new HttpError(400, 'invalid_request');
  return value;
}

function stableRouteParam(c: Parameters<typeof requirePrincipal>[0], name: string): string {
  const parsed = StableIdSchema.safeParse(routeParam(c, name));
  if (!parsed.success) throw new HttpError(400, 'invalid_request', undefined, parsed.error.issues);
  return parsed.data;
}

function invalidManifest(error: ManifestInvalid): HttpError {
  return new HttpError(422, 'build_manifest_invalid', undefined, { buildId: error.buildId });
}

function ownedGame(c: Parameters<typeof requirePrincipal>[0]): {
  principal: Extract<Principal, { kind: 'user' }>;
  game: GameRow;
} {
  const principal = requirePrincipal(c, ['user']);
  const game = authorizedGame(c, 'game.edit');
  return { principal, game };
}

async function refreshEditorPrincipal(c: Parameters<typeof requirePrincipal>[0], userId: string): Promise<void> {
  for (const resolve of c.get('deps').registry.principalResolvers) {
    const principal = await resolve(c);
    if (!principal) continue;
    if (principal.kind !== 'user' || principal.userId !== userId) throw new HttpError(403, 'forbidden');
    c.set('principal', principal);
    return;
  }
  throw new HttpError(403, 'forbidden');
}

function selectsCatalogueAsset(commands: readonly EditorCommand[]): boolean {
  return commands.some((command) => {
    if (command.op !== 'set' || typeof command.value !== 'object' || command.value === null) return false;
    const id = (command.value as { id?: unknown }).id;
    return typeof id === 'string' && /^t[12]:/u.test(id);
  });
}

function containsCatalogueId(value: unknown, key?: string | number): boolean {
  const pending: Array<{ value: unknown; key?: string | number }> = [{ value, key }];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (current.key === 'id' && typeof current.value === 'string' && /^t[12]:/u.test(current.value)) return true;
    if (typeof current.value === 'object' && current.value !== null) {
      pending.push(...Object.entries(current.value).map(([key, value]) => ({ key, value })));
    }
  }
  return false;
}

function resetsSlot(commands: readonly EditorCommand[], slot: AssetSlot): boolean {
  const command = [...commands]
    .reverse()
    .find(
      (candidate) =>
        candidate.op !== 'invoke' &&
        candidate.control === slot.control.id &&
        (candidate.targets === 'global' ? slot.target === 'global' : candidate.targets.includes(slot.target)),
    );
  return command?.op === 'reset';
}

function readableGame(c: Parameters<typeof requirePrincipal>[0]): GameRow {
  const principal = requirePrincipal(c, ['user']);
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
  return game;
}

async function playerDesign(
  c: Parameters<typeof requirePrincipal>[0],
  game: GameRow,
  design: { rev: number; buildId: string | null; doc: DesignDoc },
  branchId: string,
  issuedAt: number,
  releaseId: string | null = null,
) {
  if (!design.buildId) return { ...design, branchId };
  const deps = c.get('deps');
  const principal = requirePrincipal(c, ['user']);
  const permit = await issueSnapshotPermit(
    deps,
    game.id,
    principal.userId,
    c.req.raw.headers,
    { rev: design.rev, buildId: design.buildId, doc: design.doc },
    releaseId,
    issuedAt,
  ).catch(() => undefined);
  return withBuildWasmRuntime(getDesignRuntime(deps).source, game.id, {
    ...design,
    branchId,
    ...(permit ? { snapshotPermit: permit } : {}),
  });
}

function branchFor(c: Parameters<typeof requirePrincipal>[0], gameId: string) {
  try {
    return resolveBranch(c.get('deps').sqlite, gameId, routeParam(c, 'branch'));
  } catch (error) {
    if (error instanceof BranchNotFound) throw new HttpError(404, 'branch_not_found');
    throw error;
  }
}

function validateBodyPath(
  body: z.output<typeof transactionBody>,
  gameId: string,
  branchId: string,
  branchName: string,
) {
  if (body.gameId !== undefined && body.gameId !== gameId) throw new HttpError(400, 'game_mismatch');
  if (body.branchId !== undefined && body.branchId !== branchId && body.branchId !== branchName) {
    throw new HttpError(400, 'branch_mismatch');
  }
}

async function validateTransaction(
  deps: AppDeps,
  runtime: DesignRuntime,
  branch: ReturnType<typeof resolveBranch>,
  body: z.output<typeof transactionBody>,
  inspectPatches: boolean,
): Promise<{ controls: ControlDecl[]; doc?: DesignDoc }> {
  try {
    for (const [field, value] of [
      ['patches', body.patches],
      ['inverse', body.inverse],
    ] as const) {
      const result = validatePatches(value);
      if (!result.ok) {
        const errors = result.errors.map((error) => ({ ...error, path: error.path.replace(/^patches/, field) }));
        throw new HttpError(422, 'invalid_transaction', undefined, errors);
      }
    }
  } catch (error) {
    if (error instanceof PatchTooLargeError) throw new HttpError(413, 'patch_too_large');
    throw error;
  }

  if (branch.latestBuildId === null || (body.commands.length === 0 && !inspectPatches)) return { controls: [] };
  const restores = body.commands.filter((command) => command.op === 'invoke' && command.command === 'entity.restore');
  if (restores.length) {
    const txs = effectiveTransactions(readChain(deps.sqlite, branch.id));
    const previous = [...txs]
      .reverse()
      .find((tx) =>
        tx.commands.some(
          (command) =>
            command.op === 'invoke' &&
            command.command === 'entity.reset' &&
            JSON.stringify(command.args) === JSON.stringify(restores[0]?.args),
        ),
      );
    const matches =
      previous &&
      new Set(restores.map((restore) => JSON.stringify(restore.args))).size === restores.length &&
      canonical(body.patches) === canonical(previous.inverse) &&
      canonical(body.inverse) === canonical(previous.patches) &&
      restores.every((restore) =>
        previous.commands.some(
          (command) =>
            command.op === 'invoke' &&
            command.command === 'entity.reset' &&
            typeof command.args === 'object' &&
            command.args !== null &&
            typeof (command.args as Record<string, unknown>).resetToken === 'string' &&
            JSON.stringify(command.args) === JSON.stringify(restore.args) &&
            previous.inverse.some(
              (patch) =>
                patch.op === 'add' &&
                patch.path.length === 2 &&
                patch.path[0] === 'entities' &&
                patch.path[1] === (command.args as Record<string, unknown>).entityId,
            ),
        ),
      );
    if (!matches) throw new HttpError(422, 'invalid_entity_restore');
    try {
      const base = await runtime.source.load(branch.gameId, branch.latestBuildId);
      const index = txs.findIndex((tx) => tx.id === previous.id);
      const local = findTransaction(deps.sqlite, previous.id);
      if (index < 0 || !local || local.branchId !== branch.id || local.baseBuildId !== branch.latestBuildId)
        throw new HttpError(422, 'invalid_entity_restore');
      const input = { gameId: branch.gameId, branchId: branch.id, buildId: branch.latestBuildId, baseDoc: base };
      const before = reduce({ ...input, txs: txs.slice(0, index) });
      const resetState = reduce({ ...input, txs: txs.slice(0, index + 1) });
      const currentState = reduce({ ...input, txs });
      const after = reduce({
        ...input,
        txs: [
          ...txs,
          {
            ...previous,
            rev: (txs.at(-1)?.rev ?? 0) + 1,
            commands: body.commands,
            patches: body.patches,
            inverse: body.inverse,
          },
        ],
      });
      const state = (working: typeof before) => ({
        entries: Object.fromEntries(
          Object.entries(working.entries).map(([key, { txId, rev, ...entry }]) => {
            void txId;
            void rev;
            return [key, entry];
          }),
        ),
        entityOps: Object.fromEntries(
          Object.entries(working.entityOps).map(([key, { txId, ...entity }]) => {
            void txId;
            return [key, entity];
          }),
        ),
      });
      const normalized = (working: typeof before) => canonical(JSON.parse(JSON.stringify(state(working))));
      const [resetDoc, currentDoc] = await Promise.all([
        snapshotAt(deps.sqlite, runtime.source, branch.id, local.rev),
        snapshotAt(deps.sqlite, runtime.source, branch.id, branch.headRev),
      ]);
      if (
        normalized(resetState) !== normalized(currentState) ||
        canonical(resetDoc.doc) !== canonical(currentDoc.doc) ||
        normalized(before) !== normalized(after)
      )
        throw new HttpError(422, 'invalid_entity_restore');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(422, 'invalid_entity_restore');
    }
  }
  const { doc } = await snapshotAt(deps.sqlite, runtime.source, branch.id, branch.headRev);
  const manifest = await runtime.source.manifest(branch.gameId, branch.latestBuildId);
  const controlsResult = z.array(controlDeclSchema).safeParse((manifest as Record<string, unknown>).controls ?? []);
  if (!controlsResult.success) throw new HttpError(422, 'invalid_transaction', undefined, controlsResult.error.issues);
  const commands = validateCommands(controlsResult.data, doc, body.commands);
  if (!commands.ok) throw new HttpError(422, 'invalid_transaction', undefined, commands.errors);
  return { controls: controlsResult.data, doc };
}

function effectiveAfter(c: Parameters<typeof parseQuery>[0], queryAfter: number): number {
  const lastEventId = c.req.header('last-event-id');
  if (lastEventId === undefined || !/^\d+$/.test(lastEventId)) return queryAfter;
  return Math.max(queryAfter, Number(lastEventId));
}

function transactionStream(
  c: Parameters<typeof streamSSE>[0],
  branchId: string,
  after: number,
  deps: AppDeps,
  hub: DesignStreamHub,
) {
  return streamSSE(c, async (stream) => {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let queue: Promise<unknown> = Promise.resolve();
    let live = false;
    let lastSent = after;
    const pending: Transaction[] = [];
    const write = (transaction: Transaction) => {
      if (transaction.rev <= lastSent) return;
      lastSent = transaction.rev;
      queue = queue.then(async () => stream.write(formatTransactionFrame(transaction)));
      void queue.catch(finish);
    };
    const detach = hub.subscribe(branchId, (transaction) => {
      if (live) write(transaction);
      else pending.push(transaction);
    });

    try {
      for (const transaction of readTransactions(deps.sqlite, branchId, after, Number.MAX_SAFE_INTEGER)) {
        write(transaction);
      }
      live = true;
      for (const transaction of [...pending].sort((left, right) => left.rev - right.rev)) write(transaction);
      stream.onAbort(finish);
      const keepalive = setInterval(() => {
        queue = queue.then(async () => stream.write(': ping\n\n'));
        void queue.catch(finish);
      }, 25_000);
      keepalive.unref();
      try {
        await queue;
        await finished;
      } finally {
        clearInterval(keepalive);
      }
    } finally {
      detach();
    }
  });
}

const routes = new Hono<ApiBindings>()
  .post('/games/:gameId/branches/:branch/lease', async (c) => {
    const { principal, game } = ownedGame(c);
    const body = await parseBody(c, leaseBody);
    const branch = branchFor(c, game.id);
    return c.json(
      acquireLease(c.get('deps').sqlite, {
        gameId: game.id,
        branchId: branch.id,
        userId: principal.userId,
        sessionId: body.sessionId,
      }),
    );
  })
  .post('/games/:gameId/branches/:branch/lease/heartbeat', async (c) => {
    const { principal, game } = ownedGame(c);
    const body = await parseBody(c, fencedLeaseBody);
    const branch = branchFor(c, game.id);
    try {
      return c.json(
        heartbeatLease(c.get('deps').sqlite, {
          gameId: game.id,
          branchId: branch.id,
          userId: principal.userId,
          sessionId: body.sessionId,
          token: body.token,
        }),
      );
    } catch (error) {
      if (error instanceof LeaseMismatch) return c.json({ holder: 'other-session' }, 423);
      throw error;
    }
  })
  .delete('/games/:gameId/branches/:branch/lease', async (c) => {
    const { principal, game } = ownedGame(c);
    const body = await parseBody(c, fencedLeaseBody);
    const branch = branchFor(c, game.id);
    const released = releaseLease(c.get('deps').sqlite, {
      gameId: game.id,
      branchId: branch.id,
      userId: principal.userId,
      sessionId: body.sessionId,
      token: body.token,
    });
    return released ? c.body(null, 204) : c.json({ holder: 'other-session' }, 423);
  })
  .post('/games/:gameId/branches/:branch/transactions', async (c) => {
    const principal = requirePrincipal(c, ['user', 'service']);
    const body = await parseBody(c, transactionBody);
    if (body.commands.some((command) => command.op === 'invoke' && command.command === 'build.switch'))
      throw new HttpError(400, 'reserved_command');
    const deps = c.get('deps');
    let gameId = routeParam(c, 'gameId');
    let actor: string;
    if (principal.kind === 'user') {
      const game = ownedGame(c).game;
      gameId = game.id;
      actor = principal.userId;
      if (body.kind !== 'manual') throw new HttpError(403, 'forbidden');
      if (body.actor !== undefined && body.actor !== actor) throw new HttpError(400, 'actor_mismatch');
    } else {
      if (body.kind === 'manual' || body.leaseToken !== 0) throw new HttpError(403, 'forbidden');
      const parsedActor = StableIdSchema.safeParse(body.actor);
      if (!parsedActor.success) throw new HttpError(400, 'invalid_actor');
      actor = parsedActor.data;
    }
    const branch = branchFor(c, gameId);
    validateBodyPath(body, gameId, branch.id, routeParam(c, 'branch'));
    const patchHasCatalogueId = body.patches.some((patch) => containsCatalogueId(patch.value, patch.path.at(-1)));
    const inspectPatches = patchHasCatalogueId;
    // Fence older tabs before any validation or lock can wait long enough for a proxy timeout.
    if (
      principal.kind === 'user' &&
      branch.latestBuildId !== null &&
      c.req.header('x-ogm-asset-lock-recovery') !== 'snapshot-v1' &&
      (selectsCatalogueAsset(body.commands) || patchHasCatalogueId)
    ) {
      if (body.sessionId) {
        releaseLease(deps.sqlite, {
          gameId,
          branchId: branch.id,
          userId: actor,
          sessionId: body.sessionId,
          token: body.leaseToken,
        });
      }
      return c.json({ holder: 'read-only mode; reload to continue' }, 423);
    }
    if (branch.headRev !== body.baseRev) return c.json({ headRev: branch.headRev }, 409);
    const runtime = getDesignRuntime(deps);
    const { controls, doc } = await validateTransaction(deps, runtime, branch, body, inspectPatches);
    let inverseCommands;
    if (branch.latestBuildId && body.commands.length && body.commands.every((command) => command.op !== 'invoke')) {
      const baseDoc = await runtime.source.load(gameId, branch.latestBuildId);
      const prior = reduce({
        gameId,
        branchId: branch.id,
        buildId: branch.latestBuildId,
        baseDoc,
        txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
      });
      inverseCommands = inverseCommandsForControls(body.commands, prior);
    }

    let patchSlotIds: string[] = [];
    if (doc && inspectPatches && controls.some((control) => control.widget.kind === 'asset')) {
      let patchSlots: ReturnType<typeof patchedSlotAssets>;
      try {
        patchSlots = patchedSlotAssets(controls, doc, body.patches);
      } catch {
        throw new HttpError(422, 'invalid_transaction');
      }
      if (patchSlots.changed.length > 0 && branch.latestBuildId) {
        const baseDoc = patchSlots.changed.some((slot) => resetsSlot(body.commands, slot))
          ? await runtime.source.load(gameId, branch.latestBuildId)
          : undefined;
        patchSlotIds = patchSlots.changed.flatMap((slot) => {
          const value = rawSlotValue(patchSlots.doc, slot);
          const previousValue = rawSlotValue(doc, slot);
          const id = typeof value === 'object' && value !== null ? (value as { id?: unknown }).id : undefined;
          const oldId =
            typeof previousValue === 'object' && previousValue !== null
              ? (previousValue as { id?: unknown }).id
              : undefined;
          if (typeof id !== 'string' || !/^t[12]:/u.test(id) || id === oldId) return [];
          if (
            baseDoc &&
            resetsSlot(body.commands, slot) &&
            sameSlotValue(rawSlotValue(patchSlots.doc, slot), rawSlotValue(baseDoc, slot))
          )
            return [];
          return [id];
        });
      }
    }
    const slotIds = [...new Set([...slotAssetIds(controls, body.commands), ...patchSlotIds])];
    let lockedSlots = false;
    try {
      if (slotIds.length > 0) {
        // Check before the external commit as well as inside appendTransaction after it.
        if (branch.status !== 'active') throw new BranchArchived();
        if (body.kind === 'manual' || body.sessionId !== undefined) {
          if (!body.sessionId) throw new LeaseMismatch();
          assertLeaseForWrite(deps.sqlite, {
            gameId,
            branchId: branch.id,
            userId: actor,
            sessionId: body.sessionId,
            token: body.leaseToken,
          });
        }
        const locked = await runtime.lockSlotAssets(gameId, slotIds);
        if (locked === 'refused') throw new HttpError(422, 'slot_asset_refused');
        if (locked !== 'locked') {
          deps.log({ event: 'design.slot_assets_not_attached', gameId, ids: slotIds, reason: 'lock_unavailable' });
          throw new HttpError(503, 'slot_asset_unavailable');
        }
        lockedSlots = true;
        if (principal.kind === 'user') {
          try {
            await refreshEditorPrincipal(c, principal.userId);
            ownedGame(c);
          } catch (error) {
            deps.log({
              event: 'design.slot_assets_not_attached',
              gameId,
              ids: slotIds,
              reason: 'authorization_changed',
            });
            throw error;
          }
        }
      }
      const transaction = appendTransaction(deps.sqlite, {
        gameId,
        branchId: branch.id,
        baseRev: body.baseRev,
        leaseToken: body.leaseToken,
        actor,
        kind: body.kind,
        label: body.label,
        baseBuildId: body.baseBuildId,
        commands: body.commands,
        patches: body.patches,
        inverse: body.inverse,
        sessionId: body.sessionId,
      });
      runtime.stream.publish(branch.id, transaction);
      return c.json({ rev: transaction.rev, ...(inverseCommands ? { inverseCommands } : {}) });
    } catch (error) {
      if (
        lockedSlots &&
        (error instanceof StaleBaseRev || error instanceof LeaseMismatch || error instanceof BranchArchived)
      ) {
        deps.log({ event: 'design.slot_assets_not_attached', gameId, ids: slotIds, reason: error.name });
      }
      if (error instanceof StaleBaseRev) return c.json({ headRev: error.headRev }, 409);
      if (error instanceof LeaseMismatch) return c.json({ holder: 'other-session' }, 423);
      if (error instanceof BranchArchived) return c.json({ error: 'branch_archived' }, 409);
      throw error;
    }
  })
  .get('/games/:gameId/branches/:branch/transactions', (c) => {
    const principal = requirePrincipal(c, ['user']);
    if (principal.capability === 'player') throw new HttpError(403, 'forbidden');
    const game = principal.platformRole !== 'none' ? readableGame(c) : ownedGame(c).game;
    const branch = branchFor(c, game.id);
    const query = parseQuery(c, transactionsQuery);
    const after = effectiveAfter(c, query.after);
    if (query.format === 'json') {
      return c.json(readTransactions(c.get('deps').sqlite, branch.id, after, Number.MAX_SAFE_INTEGER));
    }
    return transactionStream(c, branch.id, after, c.get('deps'), getDesignRuntime(c.get('deps')).stream);
  })
  .get('/games/:gameId/branches/:branch/design', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const game = readableGame(c);
    const issuedAt = Date.now();
    const branch = branchFor(c, game.id);
    const query = parseQuery(c, designQuery);
    if (principal.capability === 'player' && c.get('deps').config.artifactReleaseGate) {
      if (branch.name !== 'main' || (query.rev !== undefined && query.rev !== 'head'))
        throw new HttpError(403, 'not_allowed');
      const buildId = currentPublishedBuild(c.get('deps'), game.id);
      if (!buildId) throw new HttpError(404, 'build_not_found');
      const { design, branchId, releaseId } = await publishedSnapshotWithRelease(
        c.get('deps'),
        getDesignRuntime(c.get('deps')).source,
        game.id,
        buildId,
      );
      return c.json(await playerDesign(c, game, design, branchId, issuedAt, releaseId));
    }
    const canEdit = isCurrentGameEditor(c.get('deps'), game, principal);
    if (principal.capability === 'player' || (principal.platformRole === 'none' && !canEdit)) {
      const deps = c.get('deps');
      const current = currentPublishedBuild(deps, game.id);
      const emptyEarlyAccess =
        game.releaseState === 'coming_soon' &&
        hasGameGrant(deps.db, game.id, principal.userId) &&
        branch.latestBuildId === null;
      if (
        deps.config.artifactReleaseGate ||
        branch.name !== 'main' ||
        (query.rev !== undefined && query.rev !== 'head') ||
        (!emptyEarlyAccess && (!current || current !== branch.latestBuildId))
      ) {
        throw new HttpError(403, 'not_allowed');
      }
      // With the release gate disabled the main branch is the existing playable game.
      const design = await snapshotAt(deps.sqlite, getDesignRuntime(deps).source, branch.id);
      return c.json(await playerDesign(c, game, design, branch.id, issuedAt));
    }
    const deps = c.get('deps');
    const source = getDesignRuntime(deps).source;
    const design = await snapshotAt(deps.sqlite, source, branch.id, query.rev === 'head' ? undefined : query.rev);
    // An editor may keep a public moment public, but only when their exact design was published.
    if (branch.name === 'main' && design.buildId && currentPublishedBuild(deps, game.id) === design.buildId) {
      if (!deps.config.artifactReleaseGate) {
        const head = resolveBranch(deps.sqlite, game.id, 'main');
        if (
          (query.rev === undefined || query.rev === 'head') &&
          head.headRev === design.rev &&
          head.latestBuildId === design.buildId
        ) {
          return c.json(await playerDesign(c, game, design, branch.id, issuedAt));
        }
        return c.json(await withBuildWasmRuntime(source, game.id, { ...design, branchId: branch.id }));
      }
      try {
        const published = await publishedSnapshotWithRelease(deps, source, game.id, design.buildId);
        if (isDeepStrictEqual(design, published.design)) {
          return c.json(await playerDesign(c, game, design, branch.id, issuedAt, published.releaseId));
        }
      } catch {
        // A concurrent publish or invalid release cannot attest this draft.
      }
    }
    return c.json(await withBuildWasmRuntime(source, game.id, { ...design, branchId: branch.id }));
  })
  /* One build's own design, so a link to a reviewed build plays that build rather than the branch head. */
  .get('/games/:gameId/builds/:buildId/design', async (c) => {
    const snapshotId = c.req.query('snapshot');
    const release = c.req.query('release');
    if (snapshotId || release !== undefined) c.header('Cache-Control', 'private, no-store');
    const game = readableGame(c);
    if (snapshotId && release !== undefined) throw new HttpError(400, 'invalid_request');
    const issuedAt = Date.now();
    const buildId = stableRouteParam(c, 'buildId');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const source = getDesignRuntime(deps).source;
    if (snapshotId) {
      const captured = capturedSnapshotDesign(deps, game.id, buildId, snapshotId)?.design;
      if (!captured) throw new HttpError(404, 'build_not_found');
      const design = { rev: captured.rev, buildId, doc: captured.doc };
      if (isPlayableSnapshotBuild(deps, game.id, buildId, snapshotId)) {
        return c.json(await withBuildWasmRuntime(source, game.id, { ...design, snapshotPublic: true }));
      }
      if (!canAccessDraft(deps, game, principal)) throw new HttpError(404, 'build_not_found');
      return c.json(await withBuildWasmRuntime(source, game.id, design));
    }
    if (release !== undefined) {
      const { design, branchId, releaseId } = await publishedSnapshotForPlay(deps, source, game, buildId, release);
      return c.json(await playerDesign(c, game, design, branchId, issuedAt, releaseId));
    }
    if (principal.capability === 'player') {
      if (currentPublishedBuild(deps, game.id) !== buildId) throw new HttpError(404, 'build_not_found');
      if (deps.config.artifactReleaseGate) {
        const { design, branchId, releaseId } = await publishedSnapshotWithRelease(deps, source, game.id, buildId);
        return c.json(await playerDesign(c, game, design, branchId, issuedAt, releaseId));
      }
      const branch = resolveBranch(deps.sqlite, game.id, 'main');
      const design = await snapshotAt(deps.sqlite, source, branch.id);
      return c.json(await playerDesign(c, game, design, branch.id, issuedAt));
    }
    if (principal.platformRole === 'none' && !isCurrentGameEditor(deps, game, principal)) {
      const release = deps.db
        .select({ buildId: schema.releases.buildId, snapshotId: schema.releases.snapshotId })
        .from(schema.releases)
        .where(and(eq(schema.releases.id, game.publishedReleaseId ?? ''), eq(schema.releases.gameId, game.id)))
        .get();
      if (!release || release.buildId !== buildId) throw new HttpError(403, 'not_published');
      const snapshot = deps.db
        .select()
        .from(schema.overrideSnapshots)
        .where(eq(schema.overrideSnapshots.id, release.snapshotId))
        .get();
      if (!snapshot || snapshot.gameId !== game.id || snapshot.buildId !== buildId)
        throw new HttpError(404, 'snapshot_not_found');
      const entries = z.array(OverrideEntrySchema).parse(JSON.parse(snapshot.entriesJson));
      const operations = z.array(EntityOverrideSchema).parse(JSON.parse(snapshot.entityOpsJson));
      const workingSet = {
        gameId: game.id,
        branchId: snapshot.branchId,
        buildId,
        headRev: snapshot.headRev,
        entries: Object.fromEntries(entries.map((entry) => [entry.key, entry])),
        entityOps: Object.fromEntries(operations.map((operation) => [operation.entityId, operation])),
      };
      let base;
      try {
        base = await source.load(game.id, buildId);
      } catch {
        throw new HttpError(404, 'build_not_found');
      }
      return c.json(
        await playerDesign(
          c,
          game,
          { rev: snapshot.headRev, buildId, doc: fold(base, workingSet).doc },
          snapshot.branchId,
          issuedAt,
          game.publishedReleaseId,
        ),
      );
    }
    let doc;
    try {
      doc = await source.load(game.id, buildId);
    } catch {
      throw new HttpError(404, 'build_not_found');
    }
    const build = deps.db
      .select({ branchId: schema.builds.branchId })
      .from(schema.builds)
      .where(and(eq(schema.builds.gameId, game.id), eq(schema.builds.id, buildId)))
      .get();
    return c.json(await withBuildWasmRuntime(source, game.id, { rev: 0, buildId, branchId: build?.branchId, doc }));
  })
  .get('/games/:gameId/branches/:branch/reapply/:buildId', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    if (principal.capability === 'player') throw new HttpError(403, 'forbidden');
    const game = principal.platformRole !== 'none' ? readableGame(c) : ownedGame(c).game;
    const branch = branchFor(c, game.id);
    const buildId = stableRouteParam(c, 'buildId');
    try {
      return c.json(await getReport(c.get('deps').sqlite, getDesignRuntime(c.get('deps')).source, branch.id, buildId));
    } catch (error) {
      if (error instanceof ManifestInvalid) throw invalidManifest(error);
      if (error instanceof StaleBaseRev) return c.json({ headRev: error.headRev }, 409);
      throw error;
    }
  })
  .post('/games/:gameId/branches/:branch/reapply/:buildId/answers', async (c) => {
    const { principal, game } = ownedGame(c);
    const branch = branchFor(c, game.id);
    const buildId = stableRouteParam(c, 'buildId');
    const body = await parseBody(c, answerBody);
    const runtime = getDesignRuntime(c.get('deps'));
    try {
      const transactions = await answerReport(c.get('deps').sqlite, runtime.source, branch, buildId, body.answers, {
        actor: principal.userId,
        sessionId: body.sessionId,
        token: body.token,
      });
      transactions.forEach((transaction) => runtime.stream.publish(branch.id, transaction));
      return c.json({ rev: transactions.at(-1)!.rev });
    } catch (error) {
      if (error instanceof AnswerConflict) throw new HttpError(409, 'answer_conflict');
      if (error instanceof LeaseMismatch) return c.json({ holder: 'other-session' }, 423);
      if (error instanceof StaleBaseRev) return c.json({ headRev: error.headRev }, 409);
      if (error instanceof ManifestInvalid) throw invalidManifest(error);
      throw error;
    }
  })
  .post('/games/:gameId/branches/:branch/switch', async (c) => {
    const { principal, game } = ownedGame(c);
    const branch = branchFor(c, game.id);
    const body = await parseBody(c, switchBody);
    const runtime = getDesignRuntime(c.get('deps'));
    try {
      const switched = await switchBranchBuild(c.get('deps').sqlite, runtime.source, branch, body.buildId, {
        actor: principal.userId,
        sessionId: body.sessionId,
        token: body.token,
      });
      runtime.stream.publish(branch.id, switched.transaction);
      return c.json({ rev: switched.transaction.rev, report: switched.report });
    } catch (error) {
      if (error instanceof BuildNotTested) throw new HttpError(409, 'build_not_tested');
      if (error instanceof LeaseMismatch) return c.json({ holder: 'other-session' }, 423);
      if (error instanceof StaleBaseRev) return c.json({ headRev: error.headRev }, 409);
      if (error instanceof ManifestInvalid) throw invalidManifest(error);
      throw error;
    }
  });

export default routes;
