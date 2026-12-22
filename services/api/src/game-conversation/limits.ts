import type { Actor } from '@ogm/policy';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { isAdmin, type GameRow } from '../games/games.js';
import { capReachedBy, type Turn } from './store.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// Far more than one person writes in a day: the host should look for a page that sends by itself.
const BUSY_ANSWERS = 500;

const createLimiters = () => ({
  /**
   * Messages and pictures in one minute, for everybody. Nobody sends this fast; a page that sends by itself does.
   * Each picture costs the host's processor before its message arrives, so pictures count even if none ever does.
   */
  burst: createRateLimiter(20, MINUTE_MS),
  /** Messages in one hour, for whoever has a limit. */
  messages: createRateLimiter(60),
  /** Pictures in one hour, for whoever has a limit. */
  pictures: createRateLimiter(20),
  /** How often the agent was asked in one day, for whoever has no limit. */
  answers: createRateLimiter(BUSY_ANSWERS, DAY_MS),
  /** One line a day in the host's log about each of them who passes that number. */
  busy: createRateLimiter(1, DAY_MS),
});
const limitersByApp = new WeakMap<AppDeps, ReturnType<typeof createLimiters>>();
function limitersOf(deps: AppDeps) {
  let limiters = limitersByApp.get(deps);
  if (!limiters) limitersByApp.set(deps, (limiters = createLimiters()));
  return limiters;
}

/** A game's owner and admins have no limit in it (Kevin on #3791, 2026-12-22: "remove this limitation"). */
export const hasNoLimit = (game: Pick<GameRow, 'ownerId'>, person: Actor): boolean =>
  game.ownerId === person.userId || isAdmin(person);

/** A refusal at a limit. `resetsAt` tells the chat when its sender can send again. */
const limitReached = (code: string, resetAt?: number) =>
  new HttpError(429, code, undefined, resetAt ? { resetsAt: new Date(resetAt).toISOString() } : undefined);

export function requireRate(deps: AppDeps, name: 'burst' | 'messages' | 'pictures', userId: string): void {
  const allow = limitersOf(deps)[name];
  if (allow(userId)) return;
  throw limitReached(name === 'pictures' ? 'conversation_upload_limit' : 'rate_limited', allow.resetAt(userId));
}

/**
 * When the turn's sender has room for its answer again, or nothing while there is room. Only the host's log hears of
 * the busy day of somebody without a limit.
 */
export function dailyRoomAt(deps: AppDeps, turn: Turn, noLimit: boolean): number | undefined {
  if (noLimit) {
    const { answers, busy } = limitersOf(deps);
    if (!answers(turn.userId) && busy(turn.userId))
      deps.log({ event: 'conversation_sender_busy', userId: turn.userId, answersInADay: BUSY_ANSWERS });
    return undefined;
  }
  const cap = deps.config.gameConversationDailyTurns;
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const sentAt = cap && capReachedBy(deps.db, turn, since, cap);
  return sentAt ? Date.parse(sentAt) + DAY_MS : undefined;
}

export function requireDailyRoom(deps: AppDeps, turn: Turn, noLimit: boolean): void {
  const roomAt = dailyRoomAt(deps, turn, noLimit);
  if (roomAt) throw limitReached('conversation_daily_limit', roomAt);
}
