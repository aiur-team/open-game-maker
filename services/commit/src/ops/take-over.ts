import type { OfferContents } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import type { Moved } from '../offer-carrier.js';
import { refused } from '../result.js';
import { holds } from '../source/commit-place.js';
import type { BoundaryVerdict, CommitResult, GitHubRequest } from '../types.js';
import { repositoriesOf } from './bring-offer.js';
import type { OperationContext } from './context.js';
import { takeoverMessage } from './exchange-messages.js';
import { sharedWith, sideAt, unrelated, type Repositories, type Shared } from './exchanged.js';
import { allOf, knownAt, newsIn } from './known-states.js';
import { travels } from './merge-files.js';
import { digestOf, offerContents, type State } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { findCommit } from './stored-commit.js';
import { checkOffered } from './take-offer.js';

type TakeOver = ExtractCommitOp<'take_over'>;

const NOTHING: OfferContents = {
  ...{ values: 0, saved: [], assets: false },
  ...{ code: { files: [], count: 0 }, history: { commits: [], count: 0 } },
};

/** What the copy and the release both have; null when the copy has all of the release already. */
async function sharedWithRelease(
  op: TakeOver,
  context: OperationContext,
  repositories: Repositories,
  request: GitHubRequest,
): Promise<Shared | null | undefined> {
  const { copy, original } = repositories;
  const base = await mainHead((await context.app.forOwner(copy.owner)).request, copy);
  const ends = {
    gameId: op.originalId,
    base,
    first: 'offer' as const,
    taken: op.taken,
    takeovers: op.takeovers,
  };
  const withMain = await sharedWith(repositories, context, { ...ends, until: 'main' });
  if (!withMain) return undefined;
  const all = (shared: Shared, test: (there: string) => Promise<boolean | undefined>) =>
    Promise.all(shared.shared.map(({ there }) => test(there)));
  /* Also after the original went back to an older release. */
  if ((await all(withMain, (there) => holds(request, original, op.sha, there))).some(Boolean)) return null;
  const inRelease = (there: string) => holds(request, original, there, op.sha);
  if ((await all(withMain, inRelease)).every(Boolean)) return withMain;
  /* The original took an offer that it didn't release yet. */
  const released = await sharedWith(repositories, context, { ...ends, until: op.sha });
  return released && (await all(released, inRelease)).every(Boolean) ? released : undefined;
}

/**
 * Brings what the original released since into the copy's repository, as one commit beside everything there. The commits
 * of the original stay there: they can hold names of people and files that were taken out again (#4996).
 */
export async function takeOver(op: TakeOver, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf({ gameId: op.originalId, copyId: op.gameId }, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  const { request } = await context.app.forOwner(original.owner);
  if (!(await findCommit(request, original, op.sha)) || !(await holds(request, original, op.sha, 'main')))
    return refused('denylist', 'the original’s repository lacks the release');
  const both = await sharedWithRelease(op, context, repositories, request);
  if (both === undefined) return unrelated;
  if (both === null) return { ok: true, sha: op.sha, contents: NOTHING };
  const last = both.shared[0]!;
  const own = { request: (await context.app.forOwner(copy.owner)).request, repository: copy };
  const parents = both.shared.map(({ here }) => here);
  const known = await knownAt(own, parents, true);
  const [state, ...others] = allOf(known) as [State, ...State[]];
  const after = await sideAt(request, original, op.sha);
  const changed = newsIn(known, after.state).filter(travels);
  const contents = await offerContents({ before: { ...own, state }, known: others, after, changed });
  const { offer } = op;
  if (!offer || !changed.length) return { ok: true, sha: op.sha, contents };

  let verdict: BoundaryVerdict | undefined;
  const to = async ({ changes }: Moved) => {
    /* The copy is where it goes, so its rules count, and it names the makers of neither game. */
    const names = { gameId: op.gameId, copyId: op.originalId };
    const moved = { sha: op.sha, start: last.there, changes };
    verdict = await checkOffered(names, context, { copy: original, original: copy, sha: op.sha, moved });
    return verdict.allowed ? offer : undefined;
  };
  const { sha, changes } = await carrier.carry({ ...original, sha: op.sha }, copy, {
    ...{ identity: await context.app.identity(), message: takeoverMessage(op.sha), to },
    parents,
  });
  if (verdict && !verdict.allowed) return { ok: false, verdict };
  return { ok: true, sha, contents: { ...contents, digest: digestOf(changes) } };
}
