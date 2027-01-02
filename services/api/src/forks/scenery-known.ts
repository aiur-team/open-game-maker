import type { Sqlite } from '@ogm/db';
import type { KnownDesigns } from '@ogm/design-log';

import type { BaseDocSource } from '../design/base-doc.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch } from '../design/store.js';

/** A place in a game's design: what it holds came before. */
type Place = { branchId: string; rev: number };
type Sent = Place & { landedRev: number; landedBranchId: string };

/** The last thing that one game gave the other and that is in the other's Main, or in a state of it. */
function lastLanded(sqlite: Sqlite, from: string, to: string, within?: Place): Sent | undefined {
  return sqlite
    .prepare<[string, string, string | null, string | null, number], Sent>(
      `SELECT sent.source_branch_id AS branchId, sent.to_rev AS rev, landed.rev AS landedRev, main.id AS landedBranchId
       FROM fork_offers sent
       JOIN merge_plans plan ON plan.source_branch_id = sent.target_branch_id
       JOIN branches main ON main.id = plan.target_branch_id AND main.name = 'main'
       JOIN design_transactions landed ON landed.id = plan.landed_tx_id
       WHERE sent.source_game_id = ? AND sent.target_game_id = ? AND sent.offered_commit IS NOT NULL
         AND plan.rolled_back_tx_id IS NULL AND (? IS NULL OR (main.id = ? AND landed.rev <= ?))
       ORDER BY landed.rev DESC LIMIT 1`,
    )
    .get(from, to, within?.branchId ?? null, within?.branchId ?? null, within?.rev ?? 0);
}

/** Whether one that was sent held the other already. */
const held = (sent: Sent, other: Sent) => sent.branchId === other.landedBranchId && other.landedRev <= sent.rev;

/**
 * The designs by which scenery is compared. A repository holds scenery as the studio wrote it, not as values, so the
 * studio looks up itself what a copy and its original gave each other last; without any, it is how the copy started.
 * For a takeover, `release` is the state of the original that is taken over: it may lack an offer that was taken since.
 */
export async function sceneryKnown(
  sqlite: Sqlite,
  source: BaseDocSource,
  { copyId, originalId, release }: { copyId: string; originalId: string; release?: Place },
): Promise<KnownDesigns> {
  const offer = lastLanded(sqlite, copyId, originalId, release);
  const takeover = lastLanded(sqlite, originalId, copyId);
  const docOf = async ({ branchId, rev }: Place) => (await snapshotAt(sqlite, source, branchId, rev)).doc;
  const start: Place = { branchId: resolveBranch(sqlite, copyId, 'main').id, rev: 0 };
  const last = [
    ...(offer && !(takeover && held(takeover, offer)) ? [offer] : []),
    ...(takeover && !(offer && held(offer, takeover)) ? [takeover] : []),
  ];
  /* What the copy's maker gave away is still theirs, so for a takeover what was there before it counts too. */
  const own = release && offer && last.includes(offer) ? [takeover ?? start] : [];
  return {
    last: await Promise.all((last.length ? last : [start]).map(docOf)),
    own: await Promise.all(own.map(docOf)),
  };
}
