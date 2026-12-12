import { DeviceIdSchema, PairClaimRequestSchema, type DeviceSummary } from '@ogm/contracts/devices';
import { SyncHeaderSchema, type ScoreRecord } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { ingestDeviceRecords } from './ingest.js';
import { mintClaimToken } from './pairing.js';
import { findDevice } from './store.js';

const linkRequest = z.union([
  PairClaimRequestSchema.pick({ deviceId: true, publicKey: true, name: true, kind: true }),
  z.strictObject({ deviceId: DeviceIdSchema }),
]);
const linkLimits = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();
const secretFields = new Set(['seed', 'privateKey', 'secretKey', 'deviceKey', 'deviceToken', 'claimToken']);
const ndjson = 'application/x-ndjson';
// A full 8 MiB import of v1 records is smaller than this. Bound the number of
// outcomes an import with unusually short malformed lines can allocate.
const maxRecords = 65_536;

function mediaType(c: Context<ApiBindings>): string | undefined {
  return c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
}

function guardSecrets(raw: unknown): void {
  const pending = [raw];
  // The score contract permits an integer random seed in this exact field.
  const scoreRun = raw && typeof raw === 'object' && 'type' in raw && raw.type === 'score' && 'run' in raw && raw.run;
  while (pending.length > 0) {
    const value = pending.pop();
    if (value === null || typeof value !== 'object') continue;
    const object = value as Record<string, unknown>;
    for (const key in object) {
      if (!Object.hasOwn(object, key)) continue;
      const child = object[key];
      if (value === scoreRun && key === 'seed' && Number.isSafeInteger(child)) continue;
      if (secretFields.has(key)) throw new HttpError(422, 'secret_in_upload');
      if (child !== null && typeof child === 'object') pending.push(child);
    }
  }
}

function parseImport(text: string) {
  const lines = text.split('\n', maxRecords + 3);
  if (lines.length === maxRecords + 3) throw new HttpError(413, 'payload_too_large');
  if (lines.at(-1)?.trim() === '') lines.pop();
  if (lines.length > maxRecords + 1) throw new HttpError(413, 'payload_too_large');
  const invalid = new Set<number>();
  const [rawHeader, ...records] = lines.map((line, index): unknown => {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      invalid.add(index - 1);
      return null;
    }
    guardSecrets(raw);
    return raw;
  });
  const header = SyncHeaderSchema.safeParse(rawHeader);
  if (!header.success || !DeviceIdSchema.safeParse(header.data.device).success) {
    throw new HttpError(400, 'invalid_sync_header');
  }
  return { header: header.data, records, invalid };
}

export async function postImport(c: Context<ApiBindings>): Promise<Response> {
  c.header('cache-control', 'no-store');
  const { userId } = requirePrincipal(c, ['user']);
  const dryRun = c.req.query('dryRun');
  if (dryRun !== undefined && dryRun !== '1') throw new HttpError(400, 'invalid_request');
  if (mediaType(c) !== ndjson) throw new HttpError(415, 'unsupported_media_type');
  const { header, records, invalid } = parseImport(await c.req.text());
  const { device: deviceId, publicKey } = header;
  const deps = c.get('deps');
  const device = findDevice(deps.db, deviceId);
  if (device && device.userId !== userId) throw new HttpError(409, 'device_paired_elsewhere');
  if (!device || device.revokedAt !== null) return c.json({ device: { deviceId, publicKey, known: false } });
  if (device.publicKey !== publicKey) throw new HttpError(409, 'device_key_mismatch');

  const bests = new Map<string, { record: ScoreRecord; board: string }>();
  const { results, profileMappings } = ingestDeviceRecords(deps, {
    device,
    accountUserId: userId,
    source: 'file',
    header,
    records,
    dryRun: dryRun === '1',
    onNewBest: (record, board) => bests.set(JSON.stringify([record.game, board.key]), { record, board: board.title }),
  });
  const headerProfiles = new Map(header.profiles.map(({ profileId, name }) => [profileId, name]));
  const profiles = [...headerProfiles].map(([profileId, name]) => ({
    profileId,
    name,
    mappedToMe: profileMappings.get(profileId) === userId,
  }));
  const gameTitle = deps.sqlite.prepare<[string], { title: string }>('SELECT title FROM games WHERE id = ?');
  const summary = {
    scores: 0,
    newScores: 0,
    newBests: [...bests.values()].map(({ record, board }) => ({
      game: gameTitle.get(record.game)?.title ?? record.game,
      player: record.player,
      board,
      value: record.value,
    })),
    duplicates: 0,
    flagged: 0,
    savesApplied: 0,
    saveConflicts: 0,
    unsupported: 0,
  };
  for (const [index, result] of results.entries()) {
    const raw = records[index];
    if (raw && typeof raw === 'object' && 'type' in raw && raw.type === 'score') summary.scores += 1;
    switch (result.status) {
      case 'accepted':
        summary.newScores += 1;
        break;
      case 'duplicate':
        summary.duplicates += 1;
        break;
      case 'flagged':
        summary.flagged += 1;
        break;
      case 'save_applied':
        summary.savesApplied += 1;
        break;
      case 'save_conflict':
        summary.saveConflicts += 1;
        break;
      case 'unsupported':
        summary.unsupported += 1;
        break;
      case 'rejected':
        if (invalid.has(index)) result.reason = 'invalid_json';
        break;
    }
  }
  return c.json({ device: { deviceId, known: true, name: device.name }, summary, profiles, results });
}

export async function postLink(c: Context<ApiBindings>): Promise<Response> {
  c.header('cache-control', 'no-store');
  const { userId } = requirePrincipal(c, ['user']);
  if (mediaType(c) !== 'application/json') throw new HttpError(415, 'unsupported_media_type');
  const deps = c.get('deps');
  let limit = linkLimits.get(deps);
  if (limit === undefined) {
    limit = createRateLimiter(20);
    linkLimits.set(deps, limit);
  }
  if (!limit(userId)) throw new HttpError(429, 'rate_limited');
  const request = await parseBody(c, linkRequest);
  const { deviceId } = request;
  const linked = deps.sqlite
    .transaction(() => {
      const { db } = deps;
      const previous = findDevice(db, deviceId);
      if (previous && previous.userId !== userId) throw new HttpError(409, 'device_paired_elsewhere');

      let row = previous;
      if ('publicKey' in request) {
        const { publicKey, name, kind } = request;
        if (row && row.publicKey !== publicKey) throw new HttpError(409, 'device_key_mismatch');
        const keyOwner = db
          .select({ id: schema.devices.id })
          .from(schema.devices)
          .where(eq(schema.devices.publicKey, publicKey))
          .get();
        if (keyOwner && keyOwner.id !== deviceId) throw new HttpError(409, 'device_key_in_use');
        if (!row || row.revokedAt !== null) {
          const changes = {
            userId,
            name,
            kind,
            pairedVia: 'file' as const,
            tokenHash: null,
            pairingId: null,
            revokedAt: null,
            lastSeenAt: null,
            createdAt: row?.createdAt ?? new Date().toISOString(),
          };
          row = db
            .insert(schema.devices)
            .values({ id: deviceId, publicKey, ...changes })
            .onConflictDoUpdate({ target: schema.devices.id, set: changes })
            .returning()
            .get();
        }
      } else if (!row || row.revokedAt !== null || row.pairedVia !== 'file') {
        throw new HttpError(404, 'device_not_found');
      }
      const { pairJson } = mintClaimToken(deps, {
        userId,
        gameIds: [],
        device: { deviceId, publicKey: row.publicKey },
      });
      const device: DeviceSummary = {
        deviceId,
        name: row.name,
        kind: row.kind,
        runtime: row.runtime,
        pairedVia: row.pairedVia,
        createdAt: row.createdAt,
        lastSeenAt: row.lastSeenAt,
      };
      return { device, pairJson };
    })
    .immediate();
  return c.json(linked);
}
