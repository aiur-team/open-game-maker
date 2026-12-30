import { DesignDocSchema, isEditorSave, ROOT_GAME_PATH } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import type { OfferCarrier } from '../offer-carrier.js';
import { refused } from '../result.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { distributeDesign } from './distribute-design.js';
import { changedPaths, readGameFolder } from './game-folder.js';
import { createCommit, createTree, type TreeEntry } from './git-data.js';
import { offerContents } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { statusOf, tipOf } from './save-version.js';
import { findCommit } from './stored-commit.js';

type BringOffer = ExtractCommitOp<'bring_offer'>;
type ReadOffer = ExtractCommitOp<'read_offer'>;
type DropOffer = ExtractCommitOp<'drop_offer'>;
type Repositories = { copy: GameRepository; original: GameRepository; carrier: OfferCarrier };

const unrelated: CommitResult = {
  ok: false,
  unrelated: true,
  verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'the copy and its original share no history' }] },
};

const nameOf = ({ owner, name }: GameRepository) => `${owner}/${name}`.toLowerCase();

/** Undefined when one of them has no repository of its own: then nothing of one can be brought into the other. */
async function repositoriesOf(
  op: BringOffer | ReadOffer | DropOffer,
  context: OperationContext,
): Promise<Repositories | undefined> {
  const [original, copy] = [await context.repos.resolve(op.gameId), await context.repos.resolve(op.copyId)];
  const own = [original, copy].every(({ path }) => path === ROOT_GAME_PATH);
  if (!own || nameOf(original) === nameOf(copy) || !context.offers) return undefined;
  return { copy, original, carrier: context.offers };
}

async function commitOf(request: GitHubRequest, { owner, name }: GameRepository, sha: string) {
  const route = 'GET /repos/{owner}/{repo}/git/commits/{commit_sha}';
  return (await request<{ tree: { sha: string } }>(route, { owner, repo: name, commit_sha: sha })).data;
}

/**
 * Scenes, presets and fights belong to the game, so its makers have them in every version, and they are saved on
 * `main`. What was saved there since the version started goes with it.
 */
async function savedSince(request: GitHubRequest, copy: GameRepository, version: string): Promise<TreeEntry[]> {
  const main = await mainHead(request, copy);
  const { data } = await request<{ merge_base_commit: { sha: string } }>(
    'GET /repos/{owner}/{repo}/compare/{basehead}',
    { owner: copy.owner, repo: copy.name, per_page: 1, basehead: `${version}...${main}` },
  );
  const [started, now] = await Promise.all(
    [data.merge_base_commit.sha, main].map(async (sha) => {
      const { entries, truncated } = await readGameFolder({ request, repository: copy, sha, gamePath: copy.path });
      if (truncated) throw new Error('game source tree is too large');
      return entries.filter(({ path }) => isEditorSave(path));
    }),
  );
  return changedPaths(started!, now!).map((path) => {
    const entry = now!.find((each) => each.path === path);
    return { path, mode: entry?.mode ?? '100644', type: 'blob', sha: entry?.sha ?? null };
  });
}

/** Where the offer starts from, and what has to change there for it to hold all that is offered. */
async function prepare(op: BringOffer | ReadOffer, context: OperationContext, copy: GameRepository) {
  const { request } = await context.app.forOwner(copy.owner);
  if (op.from !== undefined && !(await findCommit(request, copy, op.from)))
    return refused('denylist', 'the repository lacks the offered version');
  const base = op.from ?? (await mainHead(request, copy));
  const files = await distributeDesign(request, copy, base, DesignDocSchema.parse(JSON.parse(op.design)));
  const saves = op.from === undefined ? [] : await savedSince(request, copy, base);
  return { request, base, files, saves };
}

/** The commit that holds what is offered, on a branch of the copy that nothing changes afterwards. */
async function commitOffer(op: BringOffer, context: OperationContext, copy: GameRepository) {
  const made = await tipOf((await context.app.forOwner(copy.owner)).request, copy, op.offer);
  if (made !== undefined) return made;
  const prepared = await prepare(op, context, copy);
  if (!('base' in prepared)) return prepared;
  const { request, base, files, saves } = prepared;
  const checked = { kind: op.kind, gameId: op.copyId, repository: copy, sha: base, files, gamePath: copy.path };
  const verdict = await context.gate.evaluate(checked);
  if (!verdict.allowed) return { ok: false as const, verdict };

  const before = (await commitOf(request, copy, base)).tree.sha;
  const entries = [...files.map((file) => ({ mode: '100644', type: 'blob' as const, ...file })), ...saves];
  const tree = entries.length ? await createTree(request, copy, entries, before) : before;
  if (op.waiting !== undefined && (await commitOf(request, copy, op.waiting)).tree.sha === tree) return op.waiting;
  const sha =
    tree === before
      ? base
      : await createCommit(request, copy, 'offer: what is offered', tree, await context.app.identity(), [base]);
  const ref = { owner: copy.owner, repo: copy.name, ref: `refs/heads/${op.offer}`, sha };
  await request('POST /repos/{owner}/{repo}/git/refs', ref);
  return sha;
}

async function removeBranch(context: OperationContext, { owner, name }: GameRepository, branch: string) {
  const { request } = await context.app.forOwner(owner);
  try {
    await request('DELETE /repos/{owner}/{repo}/git/refs/{ref}', { owner, repo: name, ref: `heads/${branch}` });
  } catch (error) {
    /* GitHub answers 422 for a branch that is gone already. */
    if (statusOf(error) !== 404 && statusOf(error) !== 422) throw error;
  }
}

/** An offer is a branch of the copy, brought into the original's repository beside everything that is there (#4912). */
export async function bringOffer(op: BringOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  const sha = await commitOffer(op, context, copy);
  if (typeof sha !== 'string') return sha;
  const ancestor = await carrier.ancestor({ ...copy, sha }, original);
  if (ancestor === undefined) {
    await removeBranch(context, copy, op.offer);
    return unrelated;
  }
  const stays = original.visibility === 'public' && copy.visibility !== 'public';
  if (!stays && sha !== op.waiting) await carrier.bring(copy, original, op.offer);
  const { request } = await context.app.forOwner(copy.owner);
  const contents = await offerContents({ request, copy, ancestor, base: sha, files: [], saves: [] });
  return { ok: true, sha, contents, ...(stays ? { stays } : {}) };
}

/** What an offer of this would hold, for its maker to see before sending it. */
export async function readOffer(op: ReadOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  const prepared = await prepare(op, context, copy);
  if (!('base' in prepared)) return prepared;
  const { base: sha } = prepared;
  const ancestor = await carrier.ancestor({ ...copy, sha }, original);
  if (ancestor === undefined) return unrelated;
  return { ok: true, sha, contents: await offerContents({ ...prepared, copy, ancestor }) };
}

export async function dropOffer(op: DropOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  await carrier.drop(original, op.offer);
  await removeBranch(context, copy, op.offer);
  return { ok: true, sha: op.offer };
}
