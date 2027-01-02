import type { Ancestor, OfferCarrier } from '../offer-carrier.js';
import { holds } from '../source/commit-place.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { changedPaths } from './game-folder.js';
import { travels } from './merge-files.js';
import { stateAt, type Side } from './offer-contents.js';
import { findCommit, offeredHere, storedCommit } from './stored-commit.js';

/** What a copy and its original gave each other so far, in both directions: an offer and a takeover start from the last of it. */
export type Repositories = { copy: GameRepository; original: GameRepository; carrier: OfferCarrier };

export const unrelated: CommitResult = {
  ok: false,
  unrelated: true,
  verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'the copy and its original share no history' }] },
};

/** The commit of the copy that an offer was made from: it says what the original has once it took the offer. */
export const madeFrom = (message: string) =>
  /^offer: what is offered\n\nOffered-From: ([0-9a-f]{40})(?:\nOnto: [0-9a-f ]+)?$/u.exec(message.trim())?.[1];

/** The commit of the original that a takeover holds the files of. */
export const tookOver = (message: string) =>
  /^takeover: what the original released\n\nTaken-From: ([0-9a-f]{40})$/u.exec(message.trim())?.[1];
export const takeoverMessage = (released: string) =>
  `takeover: what the original released\n\nTaken-From: ${released}\n`;

export const sideAt = async (request: GitHubRequest, repository: GameRepository, sha: string): Promise<Side> => ({
  ...{ request, repository },
  state: await stateAt(request, repository, sha),
});

/** The copy's maker can write all of the copy, so what it says of a commit counts only when the files agree. */
const sameFiles = (one: Side, other: Side) =>
  !changedPaths(one.state.entries, other.state.entries).some((path) => travels(path));

/** One commit that both have. A copy without the original's history has another one with the same files for it. */
export type Both = { there: string; here: string };
export type Shared = {
  /** What both have: the commit to start from first. */
  shared: Both[];
  /** The commit of the copy that the original has the contents of. */
  since: string;
};
type Found = Both & { since: string };
type Ends = {
  gameId: string;
  /** The commit of the copy. */
  base: string;
  /** The commit or branch of the original. */
  until: string;
  taken?: string[] | undefined;
  takeovers?: string[] | undefined;
  /** Which one counts when an offer was taken and a release taken over without one knowing of the other. */
  first: 'offer' | 'takeover';
};
type Sides = { copy: GameRepository; original: GameRepository; here: GitHubRequest; there: GitHubRequest };

/** Where the copy started; undefined when it isn't known to be a copy of this original. */
async function startOf(
  { copy, original, carrier }: Repositories,
  context: OperationContext,
  { gameId, base }: Pick<Ends, 'gameId' | 'base'>,
): Promise<Both | undefined> {
  const ancestor: Ancestor | undefined = await carrier.ancestor({ ...copy, sha: base }, original);
  if (!ancestor) return undefined;
  if ('shared' in ancestor) return { there: ancestor.shared, here: ancestor.shared };
  if (ancestor.noted.gameId !== gameId) return undefined;
  const { request } = await context.app.forOwner(original.owner);
  const { sha } = await storedCommit(context, request, gameId, original, ancestor.noted.sha);
  if (!(await holds(request, original, sha, 'main'))) return undefined;
  const own = await context.app.forOwner(copy.owner);
  const [there, here] = [await sideAt(request, original, sha), await sideAt(own.request, copy, ancestor.first)];
  return sameFiles(there, here) ? { there: sha, here: ancestor.first } : undefined;
}

/** The last offer that the original took; undefined when there is none after `start`. */
async function lastOffer(
  { copy, original, here, there }: Sides,
  start: Both,
  { base, until, taken = [] }: Ends,
): Promise<Found | undefined> {
  for (const sha of taken) {
    const own = await offeredHere(here, copy, sha);
    if (!own) continue;
    const from = madeFrom((await findCommit(there, original, sha))?.message ?? '');
    if (!from || !(await holds(here, copy, from, base))) continue;
    if (!(await holds(there, original, sha, until))) continue;
    if (await holds(there, original, sha, start.there)) return undefined;
    if (own !== sha && !sameFiles(await sideAt(there, original, sha), await sideAt(here, copy, own))) continue;
    return { there: sha, here: own, since: from };
  }
  return undefined;
}

/** The last release that the copy took over; undefined when there is none after `start`. */
async function lastTakeover(
  { copy, original, here, there }: Sides,
  start: Both,
  { base, until, takeovers = [] }: Ends,
): Promise<Found | undefined> {
  for (const sha of takeovers) {
    const from = tookOver((await findCommit(here, copy, sha))?.message ?? '');
    if (!from || !(await holds(here, copy, sha, base))) continue;
    if (!(await holds(there, original, from, until))) continue;
    if (await holds(there, original, from, start.there)) return undefined;
    if (!sameFiles(await sideAt(there, original, from), await sideAt(here, copy, sha))) continue;
    return { there: from, here: sha, since: sha };
  }
  return undefined;
}

export async function sharedWith(
  repositories: Repositories,
  context: OperationContext,
  ends: Ends,
): Promise<Shared | undefined> {
  const { copy, original } = repositories;
  const start = await startOf(repositories, context, ends);
  if (!start) return undefined;
  const [here, there] = await Promise.all([copy, original].map(async ({ owner }) => context.app.forOwner(owner)));
  const sides: Sides = { copy, original, here: here!.request, there: there!.request };
  const offer = await lastOffer(sides, start, ends);
  const takeover = await lastTakeover(sides, start, ends);
  const knows = (later: Both, earlier: Both) => holds(sides.here, copy, earlier.here, later.here);
  let found = (ends.first === 'offer' ? [offer, takeover] : [takeover, offer]).filter((each) => each !== undefined);
  if (offer && takeover) {
    if (await knows(takeover, offer)) found = [takeover];
    else if (await knows(offer, takeover)) found = [offer];
  }
  const [last] = found;
  if (!last) return { shared: [start], since: start.here };
  const pairs = found.map(({ there, here }): Both => ({ there, here }));
  const within = await Promise.all(pairs.map((each) => holds(sides.there, original, start.there, each.there)));
  return { shared: within.some(Boolean) ? pairs : [...pairs, start], since: last.since };
}
