import type { CommitOp, CommitResult, OfferContents } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import * as forkSha from '../src/branches/fork-sha.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { snapshotAt } from '../src/design/snapshot.js';
import { offersAsCommits } from '../src/forks/offer-switch.js';
import { forker, offeredWorld } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';

type BringOffer = Extract<CommitOp, { kind: 'bring_offer' }>;
export const OFFERED = 'e'.repeat(40);
export const DIGEST = 'd'.repeat(64);
const contents: OfferContents = {
  ...{ values: 1, saved: [], assets: false, code: { files: [], count: 0 }, history: { commits: [], count: 1 } },
  digest: DIGEST,
};
/** Where the original's Main stands. */
export const MAIN = 'a'.repeat(40);

/** A copy and its original, each with a repository of its own. */
export async function ownRepositories() {
  offersAsCommits.on = true;
  const context = await offeredWorld();
  const { deps, forkId, commit, operations } = context;
  const place = (id: string, githubRepo: string) =>
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'studio', githubRepo, githubPath: '', repoVisibility: 'private' })
      .where(eq(schema.games.id, id))
      .run();
  place(ids.game, 'castle');
  place(forkId, 'spooky');
  /* Both have the original's design in their last common commit. */
  const { doc } = await snapshotAt(deps.sqlite, getDesignRuntime(deps).source, ids.main);
  vi.spyOn(forkSha, 'forkGitShaFor').mockResolvedValue(MAIN);
  const answers: Partial<Record<CommitOp['kind'], CommitResult>> = {
    bring_offer: { ok: true, sha: OFFERED, contents },
    compare_offer: { ok: true, sha: OFFERED, comparison: { design: JSON.stringify(doc), saved: [] } },
  };
  commit.mockImplementation(async (op) => {
    operations.push(op);
    return answers[op.kind] ?? { ok: true, sha: 'd'.repeat(40) };
  });
  const rows = () => deps.db.select().from(schema.forkOffers).all();
  const set = (id: string, values: Partial<typeof schema.games.$inferInsert>) =>
    deps.db.update(schema.games).set(values).where(eq(schema.games.id, id)).run();
  const offerable = async () => {
    const response = await context.app.request(`/api/v1/games/${forkId}/offerable`, {
      headers: asUser(forker.userId),
    });
    return (await response.json()) as { versions: { name: string; blocked: string | null }[]; becomesPublic: boolean };
  };
  const other = ['create_game', 'update_asset_allowlist', 'compare_offer'];
  const kinds = () => operations.map(({ kind }) => kind).filter((kind) => !other.includes(kind));
  const brought = () => operations.filter((op): op is BringOffer => op.kind === 'bring_offer');
  return { ...context, answers, rows, set, offerable, kinds, brought };
}
