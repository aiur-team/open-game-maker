import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { isServableId } from '@ogm/games-host/layout';
import type { Principal } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { canAccessDraft } from './grants.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { latestRoundForTicket } from '../review-rounds/store.js';
import { currentLiveVersion } from '../previews/live.js';
import { findLiveBinding, liveWorkspaceScope } from '../previews/live-bindings.js';
import type { GameRow } from '../games/games.js';

const checks = new WeakMap<AppDeps, Map<string, { until: number; result: Promise<boolean> }>>();
const TRACKER_RECHECK_MS = 1_000;
const TRACKER_TIMEOUT_MS = 5_000;

function activeWorkspace(deps: AppDeps, game: typeof schema.games.$inferSelect, ticket: string): Promise<boolean> {
  let entries = checks.get(deps);
  if (!entries) checks.set(deps, (entries = new Map()));
  const key = JSON.stringify([game.id, ticket, liveWorkspaceScope(game)]);
  const cached = entries.get(key);
  if (cached && cached.until > Date.now()) return cached.result;
  if (entries.size >= 1024 && !entries.has(key)) entries.delete(entries.keys().next().value!);
  const entry = { until: Number.POSITIVE_INFINITY, result: Promise.resolve(false) };
  let timer: ReturnType<typeof setTimeout> | undefined;
  entry.result = Promise.race([
    currentLiveVersion(deps, game, ticket),
    new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), TRACKER_TIMEOUT_MS))),
  ])
    .then((version) => {
      if (entries!.get(key) === entry) {
        if (version) entry.until = Date.now() + TRACKER_RECHECK_MS;
        else entries!.delete(key);
      }
      return Boolean(version);
    })
    .catch(() => {
      if (entries!.get(key) === entry) entries!.delete(key);
      return false;
    })
    .finally(() => clearTimeout(timer));
  entries.set(key, entry);
  return entry.result;
}

function permitted(
  deps: AppDeps,
  game: GameRow,
  principal: Extract<Principal, { kind: 'user' }>,
  ticket: string,
): boolean {
  if (canAccessDraft(deps, game, principal)) return true;
  if (!isReviewAdmin(deps, principal)) return false;
  const round = latestRoundForTicket(deps.db, game.id, ticket);
  if (!round || round.verdict !== null) return false;
  if (deps.db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get())
    return false;
  if (deps.db.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, round.id)).get())
    return false;
  try {
    return (JSON.parse(round.media) as { kind: string; ref: string }[]).some(
      (item) => item.kind === 'build' && item.ref === `live-${round.id}`,
    );
  } catch {
    return false;
  }
}

/** Check both the player and the currently granted live workspace on every request. */
export async function authorizedLive(
  deps: AppDeps,
  principal: Principal,
  gameId: string,
  ticket: string,
  version: string,
): Promise<string | null> {
  if (
    principal.kind !== 'user' ||
    (principal.platformRole === 'qa' && principal.capability === 'player') ||
    !isServableId(gameId) ||
    !/^[1-9]\d{0,15}$/u.test(ticket) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(version)
  )
    return null;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game || !permitted(deps, game, principal, ticket)) return null;
  if (!findLiveBinding(deps, principal.userId, gameId, ticket, version, game)) return null;
  if (!(await activeWorkspace(deps, game, ticket))) return null;
  // The workspace grant must still be active, while an existing frame remains
  // pinned to the immutable generation selected at its initial authorization.
  const latestGame = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (
    !latestGame ||
    liveWorkspaceScope(latestGame) !== liveWorkspaceScope(game) ||
    !permitted(deps, latestGame, principal, ticket)
  )
    return null;
  return findLiveBinding(deps, principal.userId, gameId, ticket, version, latestGame);
}
