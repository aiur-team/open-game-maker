import type { Actor } from '@ogm/policy';

import { accountRoleForUser } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { isAdmin } from '../games/games.js';
import { capReachedBy, type Turn } from './store.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// Far more than one person writes in a day: the host should look for a page that sends by itself.
const BUSY_ANSWERS = 500;

const createLimiters = () => ({
  /** Messages in one hour. */
  messages: createRateLimiter(60),
  /** Pictures in one hour. */
  pictures: createRateLimiter(20),
  /** Of those, the ones the app adds by itself. The rest stays for what the person attaches. */
  views: createRateLimiter(10),
  /** Messages in one minute, for whoever has no limit. Nobody writes this fast; a page that sends by itself does. */
  burst: createRateLimiter(20, MINUTE_MS),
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

/**
 * The instance's owner and its admins have no limit in any game (Kevin on #3791, 2026-12-22: "remove this
 * limitation"). Every other maker keeps theirs, in their own games too: each answer costs the instance money.
 */
export const hasNoLimit = (deps: AppDeps, person: Actor): boolean =>
  isAdmin(person) || person.userId === deps.config.instanceOwnerId;

/** The same from the allow list alone: a task's chat answers after its request has ended, or after a restart. */
export const hasNoLimitNow = (deps: AppDeps, userId: string): boolean =>
  accountRoleForUser(deps.db, userId) === 'admin' || userId === deps.config.instanceOwnerId;

/** A refusal at a limit. `resetsAt` tells the chat when its sender can send again. */
const limitReached = (code: string, resetAt?: number) =>
  new HttpError(429, code, undefined, resetAt ? { resetsAt: new Date(resetAt).toISOString() } : undefined);

export function requireRate(deps: AppDeps, name: 'messages' | 'pictures' | 'views' | 'burst', userId: string): void {
  const allow = limitersOf(deps)[name];
  if (allow(userId)) return;
  throw limitReached(
    name === 'pictures' || name === 'views' ? 'conversation_upload_limit' : 'rate_limited',
    allow.resetAt(userId),
  );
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
  const sentAt = cap && capReachedBy(deps.db, turn.userId, since, turn.id, cap);
  return sentAt ? Date.parse(sentAt) + DAY_MS : undefined;
}

export function requireDailyRoom(deps: AppDeps, turn: Turn, noLimit: boolean): void {
  const roomAt = dailyRoomAt(deps, turn, noLimit);
  if (roomAt) throw limitReached('conversation_daily_limit', roomAt);
}
