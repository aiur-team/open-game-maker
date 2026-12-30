import { ROOT_GAME_PATH } from '@ogm/contracts';

import type { BoundaryVerdict, CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { changedPaths, readGameFolder } from './game-folder.js';
import { createCommit, createTree } from './git-data.js';
import { mergeFiles, type Keep, type MergedFiles } from './merge-files.js';
import { designOf } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { refused } from '../result.js';
import { findCommit, offeredHere } from './stored-commit.js';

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
 * Checks the commit of an offer while only the copy has it, by the rules of the original: what it holds must not get
 * there first. Neither game's makers may be named in it.
 */
export async function checkOffered(
  { gameId, copyId }: { gameId: string; copyId: string },
  context: OperationContext,
  { copy, original, sha }: { copy: GameRepository; original: GameRepository; sha: string },
): Promise<BoundaryVerdict> {
  const { request } = await context.app.forOwner(copy.owner);
  const commit = await findCommit(request, copy, sha);
  if (!commit?.parents[0])
    return { allowed: false, reasons: [{ code: 'denylist', detail: 'the copy lacks the offered commit' }] };
  const repository = { ...copy, visibility: original.visibility };
  for (const id of [gameId, copyId]) {
    const verdict = await checkTaken(
      context,
      { gameId: id, repository, request },
      { sha, onto: commit.parents[0].sha },
    );
    if (!verdict.allowed) return verdict;
  }
  return { allowed: true, reasons: [] };
}

/** Checks a commit that no branch holds yet like a change from outside: it may hold code of somebody else. */
export async function checkTaken(
  context: OperationContext,
  { gameId, repository, request }: Change,
  { sha, onto }: { sha: string; onto: string },
): Promise<BoundaryVerdict> {
  const folder = async (commit: string) =>
    (await readGameFolder({ request, repository, sha: commit, gamePath: repository.path })).entries;
  const [before, after] = [await folder(onto), await folder(sha)];
  const entry = (path: string, from = after) => from.find((each) => each.path === path);
  const changed = changedPaths(before, after).map((path) => {
    const [was, is] = [entry(path, before), entry(path)];
    return {
      filename: path,
      status: !is ? ('removed' as const) : was ? ('modified' as const) : ('added' as const),
      sha: (is ?? was)!.sha,
    };
  });
  if (changed.length === 0) return { allowed: true, reasons: [] };
  const checked = { kind: 'compare_offer' as const, gameId, repository, gamePath: repository.path };
  return context.gate.evaluate({ ...checked, sha, parentSha: onto, changed });
}

/** A commit with what is offered merged into `onto`, that no branch holds yet. The design in it stays as it was. */
export async function mergeTaken(
  context: OperationContext,
  { repository, request }: Change,
  { sha: theirs, keep }: { sha: string; keep: Keep },
  onto: string,
): Promise<{ sha: string; merged: MergedFiles } | CommitResult> {
  const merged = await mergeFiles({ request, repository }, { ours: onto, theirs, keep });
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

/** What taking an offer meets in the original, for its owner to decide. It changes no branch. */
export async function compareOffer(op: CompareOffer, context: OperationContext): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const { request } = await context.app.forOwner(repository.owner);
  if (repository.path !== ROOT_GAME_PATH || !(await findCommit(request, repository, op.from)))
    return refused('denylist', 'the repository lacks the commit that the offer is taken into');
  if (!(await findCommit(request, repository, op.sha))) {
    /* It waited in the copy, because everyone can read the original. */
    if (!context.offers) return refused('denylist', 'offers can’t be brought here');
    const copy = await context.repos.resolve(op.copyId);
    const sha = (await offeredHere((await context.app.forOwner(copy.owner)).request, copy, op.sha)) ?? op.sha;
    const verdict = await checkOffered(op, context, { copy, original: repository, sha });
    if (!verdict.allowed) return { ok: false, verdict };
    const how = { branch: op.offer, identity: await context.app.identity(), expected: op.sha };
    await context.offers.bring({ ...copy, sha }, repository, how);
  }
  const change = { gameId: op.gameId, repository, request };
  const taken = await mergeTaken(context, change, { sha: op.sha, keep: [] }, op.from);
  if (!('merged' in taken)) return taken;
  const verdict = await checkTaken(context, change, { sha: taken.sha, onto: op.from });
  if (!verdict.allowed) return { ok: false, verdict };
  const design = JSON.stringify(await designOf(request, repository, taken.merged.before));
  return { ok: true, sha: op.sha, comparison: { design, saved: taken.merged.saved } };
}
