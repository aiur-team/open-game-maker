import { ROOT_GAME_PATH } from '@ogm/contracts';

import type { BoundaryVerdict, CommitResult, GameRepository, GitHubRequest } from '../types.js';
import { offerRef, type Moved } from '../offer-carrier.js';
import type { OperationContext } from './context.js';
import { changedPaths, readGameFolder, type FileChange } from './game-folder.js';
import { holds } from '../source/commit-place.js';
import { createCommit, createTree } from './git-data.js';
import { madeFrom, tookOver } from './exchange-messages.js';
import { knownAt } from './known-states.js';
import { mergeFiles, type Keep, type MergedFiles } from './merge-files.js';
import { designOf, digestOf, type State } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { refused } from '../result.js';
import { findCommit, offeredHere, refAt } from './stored-commit.js';

type CompareOffer = ExtractCommitOp<'compare_offer'>;
type Change = { gameId: string; repository: GameRepository; request: GitHubRequest };

const clashing = (code: string[]): CommitResult => ({
  ok: false,
  clashes: code,
  verdict: {
    allowed: false,
    reasons: code
      .slice(0, 50)
      .map((path) => ({ code: 'path', path, detail: 'both changed this file at the same place' })),
  },
});

/**
 * Checks what an offer changes in the original while only the copy has it, by the rules of the original: what it holds
 * must not get there first. Neither game's makers may be named in it.
 */
export async function checkOffered(
  { gameId, copyId }: { gameId: string; copyId: string },
  context: OperationContext,
  { copy, original, sha, moved }: { copy: GameRepository; original: GameRepository; sha: string; moved: Moved },
): Promise<BoundaryVerdict> {
  const repository = { ...copy, visibility: original.visibility };
  for (const id of [gameId, copyId]) {
    const verdict = await evaluate(context, { gameId: id, repository }, { sha, onto: moved.start }, moved.changes);
    if (!verdict.allowed) return verdict;
  }
  return { allowed: true, reasons: [] };
}

async function evaluate(
  context: OperationContext,
  { gameId, repository }: Omit<Change, 'request'>,
  { sha, onto }: { sha: string; onto: string },
  changes: FileChange[],
): Promise<BoundaryVerdict> {
  if (changes.length === 0) return { allowed: true, reasons: [] };
  const changed = changes.map(({ path, was, is }) => ({
    filename: path,
    status: !is ? ('removed' as const) : was ? ('modified' as const) : ('added' as const),
    sha: (is ?? was)!.sha,
  }));
  const checked = { kind: 'compare_offer' as const, gameId, repository, gamePath: repository.path };
  return context.gate.evaluate({ ...checked, sha, parentSha: onto, changed });
}

/** What differs between two commits of one repository. */
async function changesIn({ repository, request }: Omit<Change, 'gameId'>, from: string, to: string) {
  const [before, after] = await Promise.all(
    [from, to].map(async (sha) => {
      const { entries, truncated } = await readGameFolder({ request, repository, sha, gamePath: repository.path });
      if (truncated) throw new Error('game source tree is too large');
      return entries;
    }),
  );
  const [was, is] = [before!, after!].map((entries) => new Map(entries.map((entry) => [entry.path, entry])));
  return changedPaths(before!, after!).map((path): FileChange => ({ path, was: was!.get(path), is: is!.get(path) }));
}

/** The clashes where the original's stays, as `scene/<id>`. */
export const keeping =
  (items: readonly string[]): Keep =>
  ({ kind, id }) =>
    items.includes(`${kind}/${id}`);

/** Checks a commit that no branch holds yet like a change from outside: it may hold code of somebody else. */
export async function checkTaken(
  context: OperationContext,
  change: Change,
  commits: { sha: string; onto: string },
): Promise<BoundaryVerdict> {
  return evaluate(context, change, commits, await changesIn(change, commits.onto, commits.sha));
}

/**
 * Whether `onto` has what an offer or a takeover goes on top of. A takeover can go on top of an offer that the original
 * took: the copy holds that one as the commit it was made from.
 */
async function standsOn({ repository, request }: Omit<Change, 'gameId'>, parent: string, onto: string, over: boolean) {
  if (await holds(request, repository, parent, onto)) return true;
  const from = over && madeFrom((await findCommit(request, repository, parent))?.message ?? '');
  return Boolean(from && (await holds(request, repository, from, onto)));
}

/** A commit with what is offered merged into `onto`, that no branch holds yet. The design in it stays as it was. */
export async function mergeTaken(
  context: OperationContext,
  { repository, request }: Change,
  { sha: theirs, keep, offer }: { sha: string; keep: Keep; offer?: true },
  onto: string,
): Promise<{ sha: string; merged: MergedFiles } | CommitResult> {
  /* An offer was shown as what it changes in what it goes on top of: git could find another commit that both have. */
  const commit = offer && (await findCommit(request, repository, theirs));
  const parents = commit ? commit.parents.map((parent) => parent.sha) : [];
  const over = Boolean(commit && tookOver(commit.message));
  const stands = await Promise.all(parents.map((parent) => standsOn({ repository, request }, parent, onto, over)));
  if (offer && !(stands.length && stands.every(Boolean)))
    return refused('denylist', 'the commit that the offer goes on top of is not there');
  const known = parents.length ? await knownAt({ request, repository }, parents, over) : undefined;
  const merged = await mergeFiles(
    { request, repository },
    { ours: onto, theirs, keep, chooseCode: over, ...(known ? { known } : {}) },
  );
  if (merged.code.length) return clashing(merged.code);
  const { data } = await request<{ tree: { sha: string } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    ...{ owner: repository.owner, repo: repository.name, commit_sha: onto },
  });
  const base = data.tree.sha;
  const tree = merged.entries.length ? await createTree(request, repository, merged.entries, base) : base;
  const identity = await context.app.identity();
  const sha = await createCommit(request, repository, 'offer: merge', tree, identity, [onto, theirs]);
  return { sha, merged };
}

const notAsShown = refused('denylist', 'the offer is not what its owner was shown');

/** What taking an offer meets in the original, for its owner to decide. It changes no branch. */
export async function compareOffer(op: CompareOffer, context: OperationContext): Promise<CommitResult> {
  const [original, copy] = [await context.repos.resolve(op.gameId), await context.repos.resolve(op.copyId)];
  let result: CommitResult | undefined;
  try {
    result = await compareIn(original, op, context);
    return result;
  } finally {
    /* Everyone can read the original: an offer that can't be taken goes back to waiting in the copy. */
    if (!result?.ok && original.visibility === 'public' && copy.visibility !== 'public')
      await context.offers?.drop(original, op.offer);
  }
}

async function compareIn(
  repository: GameRepository,
  op: CompareOffer,
  context: OperationContext,
): Promise<CommitResult> {
  const { request } = await context.app.forOwner(repository.owner);
  if (repository.path !== ROOT_GAME_PATH || !(await findCommit(request, repository, op.from)))
    return refused('denylist', 'the repository lacks the commit that the offer is taken into');
  if ((await refAt(request, repository, offerRef(op.offer).replace('refs/', ''))) !== op.sha) {
    /* It waited in the copy, because everyone can read the original. A commit without a ref can go at any time. */
    if (!context.offers) return refused('denylist', 'offers can’t be brought here');
    const copy = await context.repos.resolve(op.copyId);
    const sha = (await offeredHere((await context.app.forOwner(copy.owner)).request, copy, op.sha)) ?? op.sha;
    let refusal: BoundaryVerdict | undefined;
    const to = async (moved: Moved) => {
      const verdict = await checkOffered(op, context, { copy, original: repository, sha, moved });
      if (!verdict.allowed) refusal = verdict;
      return !verdict.allowed || digestOf(moved.changes) !== op.digest ? undefined : op.offer;
    };
    const how = { identity: await context.app.identity(), expected: op.sha, to };
    const { changes } = await context.offers.bring({ ...copy, sha }, repository, how);
    if (refusal) return { ok: false, verdict: refusal };
    if (digestOf(changes) !== op.digest) return notAsShown;
  }
  const change = { gameId: op.gameId, repository, request };
  const [parent] = (await findCommit(request, repository, op.sha))!.parents;
  if (!parent || digestOf(await changesIn(change, parent.sha, op.sha)) !== op.digest) return notAsShown;
  const taken = await mergeTaken(context, change, { sha: op.sha, keep: () => false, offer: true }, op.from);
  if (!('merged' in taken)) return taken;
  const verdict = await checkTaken(context, change, { sha: taken.sha, onto: op.from });
  if (!verdict.allowed) return { ok: false, verdict };
  const { known, saved } = taken.merged;
  const designs = (states: State[]) =>
    Promise.all(states.map(async (state) => JSON.stringify(await designOf(request, repository, state))));
  const [[design, ...others], own] = [await designs(known.last), await designs(known.own)];
  const more = { ...(others.length ? { others } : {}), ...(own.length ? { own } : {}) };
  return { ok: true, sha: op.sha, comparison: { design: design!, ...more, saved } };
}
