import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { artifactEpoch } from '../artifacts/session-grants.js';
import type { GameRow } from '../games/games.js';

type Binding = { accessId: string; expiresAt: number; userEpoch: string; gameEpoch: string; scope: string };
const PREFIX = 'live-frame-binding:';
const MAX_BINDINGS = 4096;
const TTL_MS = 60 * 60 * 1000;

const key = (userId: string, gameId: string, ticket: string, version: string) =>
  PREFIX +
  createHash('sha256')
    .update(JSON.stringify([userId, gameId, ticket, version]))
    .digest('hex');
export const liveWorkspaceScope = (game: GameRow) =>
  JSON.stringify([game.slug, game.githubOwner, game.githubRepo, game.githubPath]);

/** Keep internal live capabilities in shared API storage, never in browser responses. */
export function rememberLiveBinding(
  deps: AppDeps,
  userId: string,
  gameId: string,
  ticket: string,
  version: string,
  accessId: string,
  game: GameRow,
): void {
  const now = Date.now();
  deps.sqlite
    .prepare(
      `DELETE FROM app_meta WHERE key LIKE ? AND (json_valid(value) = 0 OR json_extract(value, '$.expiresAt') <= ?)`,
    )
    .run(`${PREFIX}%`, now);
  const id = key(userId, gameId, ticket, version);
  const existing = deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, id)).get();
  if (!existing) {
    const count = deps.sqlite.prepare('SELECT COUNT(*) AS count FROM app_meta WHERE key LIKE ?').get(`${PREFIX}%`) as {
      count: number;
    };
    if (count.count >= MAX_BINDINGS) throw new Error('live binding capacity exceeded');
  }
  const value = JSON.stringify({
    accessId,
    expiresAt: now + TTL_MS,
    userEpoch: artifactEpoch(deps.db, 'user', userId),
    gameEpoch: artifactEpoch(deps.db, 'game', gameId),
    scope: liveWorkspaceScope(game),
  } satisfies Binding);
  deps.db
    .insert(schema.appMeta)
    .values({ key: id, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

export function findLiveBinding(
  deps: AppDeps,
  userId: string,
  gameId: string,
  ticket: string,
  version: string,
  game: GameRow,
): string | null {
  const id = key(userId, gameId, ticket, version);
  const row = deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, id)).get();
  if (!row) return null;
  let binding: Binding;
  try {
    binding = JSON.parse(row.value) as Binding;
  } catch {
    return null;
  }
  if (
    !binding ||
    typeof binding.expiresAt !== 'number' ||
    binding.expiresAt <= Date.now() ||
    binding.userEpoch !== artifactEpoch(deps.db, 'user', userId) ||
    binding.gameEpoch !== artifactEpoch(deps.db, 'game', gameId) ||
    binding.scope !== liveWorkspaceScope(game) ||
    typeof binding.accessId !== 'string' ||
    !/^lv-[0-9a-f-]{36}$/u.test(binding.accessId)
  )
    return null;
  return binding.accessId;
}
