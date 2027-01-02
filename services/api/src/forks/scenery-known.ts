import type { DesignDoc } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

import type { BaseDocSource } from '../design/base-doc.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch } from '../design/store.js';

type Sent = { branchId: string; rev: number; sentAt: string; landedAt: string };

/** The last thing that one game gave the other and that is in the other's Main. */
function lastLanded(sqlite: Sqlite, from: string, to: string): Sent | undefined {
  return sqlite
    .prepare<[string, string], Sent>(
      `SELECT sent.source_branch_id AS branchId, sent.to_rev AS rev, sent.created_at AS sentAt, landed.created_at AS landedAt
       FROM fork_offers sent
       JOIN merge_plans plan ON plan.source_branch_id = sent.target_branch_id
       JOIN branches main ON main.id = plan.target_branch_id AND main.name = 'main'
       JOIN design_transactions landed ON landed.id = plan.landed_tx_id
       WHERE sent.source_game_id = ? AND sent.target_game_id = ? AND sent.offered_commit IS NOT NULL
         AND plan.rolled_back_tx_id IS NULL
       ORDER BY landed.created_at DESC, plan.id DESC LIMIT 1`,
    )
    .get(from, to);
}

/**
 * The designs by which scenery is compared. A repository holds scenery as the studio wrote it, not as values, so the
 * studio looks up itself what a copy and its original gave each other last; without any, it is how the copy started.
 */
export async function sceneryKnown(
  sqlite: Sqlite,
  source: BaseDocSource,
  { copyId, originalId, into }: { copyId: string; originalId: string; into: 'copy' | 'original' },
): Promise<DesignDoc[]> {
  const offer = lastLanded(sqlite, copyId, originalId);
  const takeover = lastLanded(sqlite, originalId, copyId);
  const docOf = async ({ branchId, rev }: Sent) => (await snapshotAt(sqlite, source, branchId, rev)).doc;
  const start = async () => (await snapshotAt(sqlite, source, resolveBranch(sqlite, copyId, 'main').id, 0)).doc;
  /* One that was sent after the other had arrived knew of it. */
  const offerCounts = offer && !(takeover && takeover.sentAt >= offer.landedAt);
  const takeoverCounts = takeover && !(offer && offer.sentAt >= takeover.landedAt);
  /* For a takeover, what the copy's maker gave away is still theirs: so what was there before it counts too. */
  if (into === 'copy')
    return [...(offerCounts ? [await docOf(offer)] : []), takeover ? await docOf(takeover) : await start()];
  const known = [...(takeoverCounts ? [takeover] : []), ...(offerCounts ? [offer] : [])];
  return known.length ? Promise.all(known.map(docOf)) : [await start()];
}
