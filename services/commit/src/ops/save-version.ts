import { DesignDocSchema } from '@ogm/contracts';

import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { distributeDesign } from './distribute-design.js';
import { createCommit, createTreeFromFiles } from './git-data.js';
import { mergedCommits } from './merged-commits.js';
import type { ExtractCommitOp } from './operation-types.js';
import { findCommit, storedCommit } from './stored-commit.js';
import { checkTaken, keeping, mergeTaken } from './take-offer.js';
import { keptFromPublic } from './unreleased-work.js';

type SaveVersion = ExtractCommitOp<'save_version'>;

const MESSAGE = 'design: save a version';

const outside: CommitResult = {
  ok: false,
  outside: true,
  verdict: {
    allowed: false,
    reasons: [{ code: 'denylist', detail: 'somebody else pushed to the branch of this version' }],
  },
};

export const statusOf = (error: unknown) => (error instanceof GitHubRequestError ? error.status : undefined);

export async function tipOf(
  request: GitHubRequest,
  repository: GameRepository,
  branch: string,
): Promise<string | undefined> {
  try {
    const { data } = await request<{ object: { sha: string } }>('GET /repos/{owner}/{repo}/git/ref/{ref}', {
      ...{ owner: repository.owner, repo: repository.name },
      ref: `heads/${branch}`,
    });
    return data.object.sha;
  } catch (error) {
    if (statusOf(error) === 404) return undefined;
    throw error;
  }
}

/** Puts a version's design on its own branch. The branch only ever goes forward, and `main` is never touched. */
export async function saveVersion(op: SaveVersion, context: OperationContext): Promise<CommitResult> {
  const effective = DesignDocSchema.parse(JSON.parse(op.design));
  const repository = await context.repos.resolve(op.gameId);
  const kept = keptFromPublic(repository, op.unreleased);
  if (kept) return kept;
  const { request } = await context.app.forOwner(repository.owner);
  const identity = await context.app.identity();
  const target = { owner: repository.owner, repo: repository.name };
  const from = (await storedCommit(context, request, op.gameId, repository, op.from)).sha;

  /** The commit to go on from; undefined when somebody else's is there. */
  const baseAt = async (tip: string | undefined): Promise<string | undefined> => {
    /* A game that moved to its own repository starts its versions again there. */
    const ours = op.head && (await findCommit(request, repository, op.head)) ? op.head : from;
    if (tip === undefined || tip === ours) return ours;
    /* One whose answer got lost is ours too. */
    const commit = await findCommit(request, repository, tip);
    const lost = commit?.message.trim() === MESSAGE && commit.author.name === identity.name;
    return lost && commit.parents[0]?.sha === ours ? tip : undefined;
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const tip = await tipOf(request, repository, op.branch);
    const base = await baseAt(tip);
    if (base === undefined) return outside;
    const [newer] = await mergedCommits(request, repository, base, [from]);
    const parents = [base, ...(await mergedCommits(request, repository, base, [from, ...(op.merged ?? [])]))];
    const change = { gameId: op.gameId, repository, request };
    const [taken] = op.taken ? await mergedCommits(request, repository, base, [op.taken.sha]) : [];
    const merged = taken
      ? await mergeTaken(
          context,
          change,
          { sha: op.taken!.sha, keep: keeping(op.taken!.keep), offer: true },
          newer ?? base,
        )
      : undefined;
    if (merged && !('merged' in merged)) return merged;
    const source = merged?.sha ?? newer ?? base;
    if (taken) parents.push(taken);
    const files = await distributeDesign(request, repository, source, effective);
    if (!files.length && parents.length === 1) return { ok: true, sha: base };
    const checked = { kind: op.kind, gameId: op.gameId, repository, sha: source, files, gamePath: repository.path };
    if (!merged) {
      const verdict = await context.gate.evaluate(checked);
      if (!verdict.allowed) return { ok: false, verdict };
    }
    const { data } = await request<{ tree: { sha: string } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
      ...target,
      commit_sha: source,
    });
    const tree = await createTreeFromFiles(request, repository, files, data.tree.sha);
    const sha = await createCommit(request, repository, MESSAGE, tree, identity, parents);
    if (merged) {
      const verdict = await checkTaken(context, change, { sha, onto: base });
      if (!verdict.allowed) return { ok: false, verdict };
    }
    try {
      if (tip === undefined)
        await request('POST /repos/{owner}/{repo}/git/refs', { ...target, ref: `refs/heads/${op.branch}`, sha });
      else
        await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
          ...target,
          ...{ ref: `heads/${op.branch}`, sha, force: false },
        });
      return { ok: true, sha };
    } catch (error) {
      /* Somebody was there first: look again. */
      if (statusOf(error) !== 422) throw error;
    }
  }
  return refused('denylist', 'the branch of this version could not be written');
}
