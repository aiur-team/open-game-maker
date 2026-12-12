import { DeviceSyncRequestSchema, type DeviceStateResponse } from '@ogm/contracts/scores';
import { StableIdSchema } from '@ogm/contracts';
import type { Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { getSaveRevision, listSaveSlots } from '../saves/store.js';
import { scoreboardsForBuild } from '../scores/boards.js';
import { deviceProfileBests, listScores } from '../scores/store.js';
import { ingestDeviceRecords } from './ingest.js';
import { libraryGamesForDevice } from './library.js';
import { actorForDevice, findPlayableGame, type DeviceRow } from './store.js';

type DevicesContext = Context<ApiBindings>;
type Profile = DeviceStateResponse['profiles'][number];
type GameState = DeviceStateResponse['games'][number];

const uploadLimits = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();
const stateQuery = z.strictObject({
  games: z
    .string()
    .default('')
    .transform((ids) => (ids ? ids.split(',') : []))
    .pipe(z.array(z.string().min(1).max(200)).max(64)),
});
const profileMapping = z.strictObject({
  userId: z.string().min(1).max(200).nullable(),
  name: z.string().min(1).max(24).optional(),
});

export function setupSync(deps: AppDeps): void {
  uploadLimits.set(deps, createRateLimiter(60, 60_000));
}

export async function postSync(c: DevicesContext, device: DeviceRow): Promise<Response> {
  const deps = c.get('deps');
  if (!uploadLimits.get(deps)!(device.id)) throw new HttpError(429, 'rate_limited');
  const body = await parseBody(c, DeviceSyncRequestSchema);
  const { results, syncedThrough } = ingestDeviceRecords(deps, {
    device,
    accountUserId: device.userId,
    source: 'wifi',
    ...body,
  });
  return c.json({ results, syncedThrough });
}

function loadSaveHeads(deps: AppDeps, gameId: string, profiles: Profile[]): GameState['saves'] {
  const byUser = new Map<string, Omit<GameState['saves'][number], 'profileId'>[]>();
  const saves: GameState['saves'] = [];
  for (const { profileId, userId } of profiles) {
    if (userId === null) continue;
    let heads = byUser.get(userId);
    if (!heads) {
      heads = listSaveSlots(deps.sqlite, userId, gameId).map(({ slotId, headRevision }) => {
        const save = getSaveRevision(deps.sqlite, userId, gameId, slotId, headRevision);
        return {
          slotId,
          headRevision,
          saveSchemaVersion: save.saveSchemaVersion,
          payloadGzipB64: Buffer.from(save.payload).toString('base64'),
        };
      });
      byUser.set(userId, heads);
    }
    for (const head of heads) saves.push({ profileId, ...head });
  }
  return saves;
}

export async function getState(c: DevicesContext, device: DeviceRow): Promise<Response> {
  const deps = c.get('deps');
  const { db, sqlite } = deps;
  const requested = new Set(parseQuery(c, stateQuery).games);
  const actor = actorForDevice(db, {
    kind: 'device',
    userId: device.userId,
    deviceId: device.id,
  });
  const profiles = sqlite
    .prepare<[string], Profile>(
      'SELECT profile_id AS profileId, name, user_id AS userId FROM device_profiles WHERE device_id = ? ORDER BY profile_id',
    )
    .all(device.id);
  const visible = [...requested].flatMap((gameId) => {
    const game = findPlayableGame(db, actor, gameId);
    return game && game.delistedAt === null ? [game] : [];
  });
  const updates = new Map(
    (await libraryGamesForDevice(deps, device, new Set(visible.map(({ id }) => id)))).map((game) => [
      game.gameId,
      game,
    ]),
  );
  const publishedRelease = sqlite.prepare<[string, string, string], { id: string }>(
    'SELECT id FROM releases WHERE game_id = ? AND build_id = ? AND id = ?',
  );
  const games: GameState[] = visible.map(({ id: gameId, publishedReleaseId }) => {
    const buildId = currentPublishedBuild(deps, gameId);
    const boards = buildId ? scoreboardsForBuild(deps, gameId, buildId) : [];
    const bests: GameState['bests'] = [];
    for (const board of boards) {
      const household = listScores(sqlite, gameId, board, device.userId, 'household', 1).entries[0];
      if (household)
        bests.push({
          board: board.key,
          player: household.player,
          value: household.value,
        });
      for (const profile of deviceProfileBests(sqlite, gameId, board, device))
        bests.push({ board: board.key, ...profile });
    }
    const update = updates.get(gameId);
    const latestReleaseId =
      update?.releaseId ??
      (buildId && publishedReleaseId ? (publishedRelease.get(gameId, buildId, publishedReleaseId)?.id ?? null) : null);
    return {
      gameId,
      latestReleaseId,
      updateUrl: update?.url ?? null,
      saves: loadSaveHeads(deps, gameId, profiles),
      bests,
    };
  });
  return c.json({ games, profiles } satisfies DeviceStateResponse);
}

export async function patchProfile(c: DevicesContext): Promise<Response> {
  const owner = requirePrincipal(c, ['user']).userId;
  const { userId, name } = await parseBody(c, profileMapping);
  const deviceId = c.req.param('deviceId');
  const profileId = c.req.param('profileId');
  if (!deviceId || !profileId) throw new HttpError(404, 'device_profile_not_found');
  if (userId !== null && userId !== owner) throw new HttpError(403, 'profile_user_not_allowed');
  const { sqlite } = c.get('deps');
  let profile = sqlite
    .prepare<[string | null, string, string, string], Profile>(
      `UPDATE device_profiles SET user_id = ? WHERE device_id = ? AND profile_id = ?
     AND EXISTS (SELECT 1 FROM devices WHERE id = device_profiles.device_id AND user_id = ? AND revoked_at IS NULL)
     RETURNING profile_id AS profileId, name, user_id AS userId`,
    )
    .get(userId, deviceId, profileId, owner);
  if (!profile && name !== undefined && StableIdSchema.safeParse(profileId).success) {
    // A first-time SD preview rolled back the new profile. Persist the user's explicit mapping for the next preview.
    profile = sqlite
      .prepare<[string, string, string, string | null, string, string, string], Profile>(
        `INSERT INTO device_profiles (device_id, profile_id, name, user_id, created_at)
         SELECT ?, ?, ?, ?, ? FROM devices WHERE id = ? AND user_id = ? AND revoked_at IS NULL
         ON CONFLICT(device_id, profile_id) DO UPDATE SET user_id = excluded.user_id
         RETURNING profile_id AS profileId, name, user_id AS userId`,
      )
      .get(deviceId, profileId, name, userId, new Date().toISOString(), deviceId, owner);
  }
  if (!profile) throw new HttpError(404, 'device_profile_not_found');
  return c.json(profile);
}
