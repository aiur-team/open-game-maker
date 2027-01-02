import type { Sqlite } from '@ogm/db';
import type { KnownDesigns } from '@ogm/design-log';

import type { BaseDocSource } from '../design/base-doc.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch } from '../design/store.js';

/** A place in a game's design: what it holds came before. */
type Place = { branchId: string; rev: number };
type Sent = Place & { landedRev: number; landedBranchId: string };

/** Whether a place has what landed elsewhere: in itself, in what its version started from, or in what was merged into it. */
function held(sqlite: Sqlite, place: Place, { landedBranchId, landedRev }: Sent): boolean {
  const before = sqlite.prepare<[string, string, number], Place>(
    `SELECT fork_parent_branch_id AS branchId, fork_parent_rev AS rev FROM branches
     WHERE id = ? AND fork_parent_branch_id IS NOT NULL
     UNION ALL
     SELECT plan.source_branch_id, plan.plan_json ->> '$.sourceHeadRev' FROM merge_plans plan
     JOIN branches source ON source.id = plan.source_branch_id AND source.game_id = plan.game_id
     JOIN design_transactions landed ON landed.id = plan.landed_tx_id
     WHERE plan.target_branch_id = ? AND plan.rolled_back_tx_id IS NULL AND landed.rev <= ?`,
  );
  const seen = new Map<string, number>();
  const open = [place];
  for (let at = open.pop(); at; at = open.pop()) {
    if (at.branchId === landedBranchId && landedRev <= at.rev) return true;
    if ((seen.get(at.branchId) ?? -1) >= at.rev) continue;
    seen.set(at.branchId, at.rev);
    open.push(...before.all(at.branchId, at.branchId, at.rev));
  }
  return false;
}

/** The last thing that one game gave the other and that is in the other's Main, or in a state of it. */
function lastLanded(sqlite: Sqlite, from: string, to: string, within?: Place): Sent | undefined {
  return sqlite
    .prepare<[string, string], Sent>(
      `SELECT sent.source_branch_id AS branchId, sent.to_rev AS rev, landed.rev AS landedRev, main.id AS landedBranchId
       FROM fork_offers sent
       JOIN merge_plans plan ON plan.source_branch_id = sent.target_branch_id
       JOIN branches main ON main.id = plan.target_branch_id AND main.name = 'main'
       JOIN design_transactions landed ON landed.id = plan.landed_tx_id
       WHERE sent.source_game_id = ? AND sent.target_game_id = ? AND sent.offered_commit IS NOT NULL
         AND plan.rolled_back_tx_id IS NULL
       ORDER BY landed.rev DESC`,
    )
    .all(from, to)
    .find((sent) => !within || held(sqlite, within, sent));
}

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
    ...(offer && !(takeover && held(sqlite, takeover, offer)) ? [offer] : []),
    ...(takeover && !(offer && held(sqlite, offer, takeover)) ? [takeover] : []),
  ];
  /* What the copy's maker gave away is still theirs, so for a takeover what was there before it counts too. */
  const own = release && offer && last.includes(offer) ? [takeover ?? start] : [];
  return {
    last: await Promise.all((last.length ? last : [start]).map(docOf)),
    own: await Promise.all(own.map(docOf)),
  };
}
