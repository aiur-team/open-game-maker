import { schema, type Db } from '@ogm/db';
import { eq, isNull } from 'drizzle-orm';

import { commitService } from '../app/commit-service.js';
import type { AppDeps } from '../app/types.js';
import { ownerIds, type GameRow } from '../games/games.js';
import { getNotifyRuntime } from '../notify/routes.js';
import { remoteUpdate } from './commit-client.js';
import { endOlderNotices, tellOwner } from './notices.js';
import { recordedSource } from './source.js';

const { appMeta, games } = schema;
const TURNS = 'external-update-turns';
const HOUR = 3_600_000;
/** One game at a time keeps within the commit service's hourly reads for this check: four a game, 12 in any hour. */
const EVERY_MS = 21 * 60_000;
const AGAIN_MS = 20 * HOUR;
const RETRY_MS = 2 * HOUR;
const GAMES_A_DAY = Math.floor((24 * HOUR) / EVERY_MS);

/** When each game is due, kept so that a restart neither repeats nor skips one. */
type Turns = Record<string, number>;

function readTurns(db: Db): Turns {
  const row = db.select().from(appMeta).where(eq(appMeta.key, TURNS)).get();
  return row ? (JSON.parse(row.value) as Turns) : {};
}

function saveTurns(db: Db, turns: Turns): void {
  const value = JSON.stringify(turns);
  db.insert(appMeta).values({ key: TURNS, value }).onConflictDoUpdate({ target: appMeta.key, set: { value } }).run();
}

/** A damaged import record leaves out its own game, not the ones after it. */
function importOf({ db, log }: AppDeps, game: GameRow) {
  try {
    return recordedSource(db, game);
  } catch {
    log({ event: 'external_update_record_unreadable', gameId: game.id });
    return undefined;
  }
}

/** The imported game that has waited longest. A failed check comes back after two hours, behind the ones due before. */
function takeTurn(deps: AppDeps, now: number): GameRow | undefined {
  const { db } = deps;
  const live = db.select().from(games).where(isNull(games.delistedAt)).all();
  const imported = live.filter((game) => importOf(deps, game));
  if (imported.length > GAMES_A_DAY) deps.log({ event: 'external_update_check_behind', games: imported.length });
  const before = readTurns(db);
  const turns: Turns = Object.fromEntries(imported.map(({ id }) => [id, before[id] ?? 0]));
  const next = imported.filter(({ id }) => turns[id]! <= now).sort((a, b) => turns[a.id]! - turns[b.id]!)[0];
  if (next) turns[next.id] = now + RETRY_MS;
  saveTurns(db, turns);
  return next;
}

/** Compares one imported game with its original and tells its owners about a new revision (#3647). */
export async function checkNextOriginal(deps: AppDeps, now = Date.now()): Promise<void> {
  if (!commitService(deps)) return;
  const { db, sqlite } = deps;
  const game = takeTurn(deps, now);
  const source = game && importOf(deps, game);
  if (!source) return;
  const update = await remoteUpdate(deps, game, source, true);
  saveTurns(db, { ...readTurns(db), [game.id]: now + AGAIN_MS });
  if (update.status === 'unknown' || update.status === 'unreadable') return;
  /* The answer took a while: the game may have another owner by now, who is told at its next turn. */
  const current = db.select().from(games).where(eq(games.id, game.id)).get();
  if (!current || current.delistedAt || current.ownerId !== game.ownerId) return;
  for (const userId of ownerIds(db, current)) {
    endOlderNotices(sqlite, userId, current, update.status === 'available' ? update.upstreamRevision : undefined);
    /* A private original was read with the main owner's GitHub account, so its news is theirs alone. */
    const mayRead = ('isPublic' in update && update.isPublic) || userId === current.ownerId;
    const notice = mayRead && update.status === 'available' && tellOwner(sqlite, userId, current, update);
    if (notice) await getNotifyRuntime(deps).deliverStored(notice);
  }
}

export function startOriginalWatch(deps: AppDeps) {
  let pending: Promise<void> | null = null;
  const tick = () => {
    pending ??= checkNextOriginal(deps)
      .catch((error: unknown) => deps.log({ event: 'external_update_check_failed', error: (error as Error).name }))
      .finally(() => {
        pending = null;
      });
  };
  tick();
  const timer = setInterval(tick, EVERY_MS);
  timer.unref();
  return { stop: () => clearInterval(timer), idle: () => pending };
}
