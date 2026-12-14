import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { grantedLiveWorkspace } from '../previews/live-workspace.js';
import { reviewDaemonForGame } from './daemon.js';
import type { ReviewRound } from './store.js';
import { readTrack, reviewCheckout } from './tracks.js';

/** Backfill a track for rounds created before track snapshots were recorded. */
export async function captureRoundTrack(
  deps: Pick<AppDeps, 'db' | 'log'>,
  round: ReviewRound,
  home?: string,
): Promise<void> {
  if (round.track === 'prototype-publish') return;
  const key = `review:track:${round.id}`;
  if (deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get()) return;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, round.gameId)).get();
  if (!game?.slug || !game.githubOwner || !game.githubRepo || game.githubPath == null) return;
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const daemon = reviewDaemonForGame(deps.db, game.id);
  try {
    const checkout =
      (await grantedLiveWorkspace(repo, round.ticket, game.slug, home)) ??
      (daemon ? await reviewCheckout(daemon.checkoutPath, round.ticket, daemon.repo) : null);
    if (!checkout) return;
    const track = await readTrack(checkout, game.githubPath, round.sha, round.track);
    if (track.category !== round.category || !track.phases.some((phase) => phase.id === round.phase)) return;
    deps.db
      .insert(schema.appMeta)
      .values({ key, value: JSON.stringify(track) })
      .onConflictDoNothing()
      .run();
  } catch (error) {
    deps.log({ event: 'review_track_capture_error', roundId: round.id, error: (error as Error).name });
  }
}
