import { homedir } from 'node:os';
import { eq } from 'drizzle-orm';
import { isRegisteredDaemon } from '@ogm/builder';
import { schema, type Db } from '@ogm/db';
import { ReviewTrack } from '@ogm/contracts';
import { listTracks, reviewCheckout } from './tracks.js';
import { phaseOwner } from './owners.js';
import type { reviewDaemonForGame } from './daemon.js';

export function isLiveRound(round: { id: string; media: string }): boolean {
  try {
    const media: unknown = JSON.parse(round.media);
    return (
      Array.isArray(media) &&
      media.some((item: { kind?: string; ref?: string }) => item.kind === 'build' && item.ref === `live-${round.id}`)
    );
  } catch {
    return false;
  }
}

export function liveTrackSnapshot(db: Db, round: { id: string; media: string }): ReviewTrack | undefined {
  if (!isLiveRound(round)) return undefined;
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `review:track:${round.id}`))
    .get();
  return row ? ReviewTrack.parse(JSON.parse(row.value)) : undefined;
}

// A live workspace may be missing or behind the daemon checkout. Include both before acting on a shared ticket,
// even when the periodic owner inspection was deferred.
export async function claimTrackOwners(
  db: Db,
  round: { id: string; media: string; gameId: string; ticket: string },
  daemon: ReturnType<typeof reviewDaemonForGame>,
  checkout: string | null | undefined,
  gamePath: string,
  tracks: ReviewTrack[],
): Promise<void> {
  const checkouts = new Set(checkout ? [checkout] : []);
  if (isLiveRound(round) && daemon) {
    try {
      checkouts.add(
        await reviewCheckout(daemon.checkoutPath, round.ticket, daemon.repo, {
          managedFleet: !isRegisteredDaemon(homedir(), daemon),
        }),
      );
    } catch (error) {
      // A verified live workspace or saved track can be used when the fleet has no ticket checkout.
      // Do not hide inaccessible or invalid existing checkouts: they may contain other ticket owners.
      if (!(error instanceof Error) || error.message !== 'review_checkout_missing') throw error;
    }
  }
  const current = await Promise.all([...checkouts].map((path) => listTracks(path, gamePath)));
  for (const candidate of [...tracks, ...current.flat()]) {
    const first = candidate.phases[0];
    if (first) phaseOwner(db, round.gameId, candidate, first.id);
  }
}
