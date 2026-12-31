import { DesignDocSchema, isEditorSave, ROOT_GAME_PATH } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import type { OfferCarrier } from '../offer-carrier.js';
import { refused } from '../result.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { distributeDesign } from './distribute-design.js';
import { holds } from '../source/commit-place.js';
import { changedPaths, excludedFromCopy, readGameFolder } from './game-folder.js';
import { createCommit, createTree, type TreeEntry } from './git-data.js';
import { isAutomation } from './merge-files.js';
import { offerContents, stateAt } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { statusOf, tipOf } from './save-version.js';
import { findCommit } from './stored-commit.js';
import { checkOffered } from './take-offer.js';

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
  return (
    await request<{ tree: { sha: string }; parents: { sha: string }[] }>(route, { owner, repo: name, commit_sha: sha })
  ).data;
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

/** The commit of the copy that an offer was made from: it says what the original has once it took the offer. */
const madeFrom = (message: string) =>
  /^offer: what is offered\n\nOffered-From: ([0-9a-f]{40})$/u.exec(message.trim())?.[1];
const messageFor = (from: string) => `offer: what is offered\n\nOffered-From: ${from}`;

type Shared = {
  /** What both have: the last commit first. */
  shared: string[];
  /** The commit of the copy that the original has the contents of. */
  since: string;
};

/** Undefined when the two share no history. */
async function sharedWith(
  { copy, original, carrier }: Repositories,
  context: OperationContext,
  { base, taken = [] }: { base: string; taken?: string[] | undefined },
): Promise<Shared | undefined> {
  const ancestor = await carrier.ancestor({ ...copy, sha: base }, original);
  if (ancestor === undefined) return undefined;
  const [here, there] = await Promise.all([copy, original].map(async ({ owner }) => context.app.forOwner(owner)));
  for (const sha of taken) {
    const from = madeFrom((await findCommit(here!.request, copy, sha))?.message ?? '');
    if (!from || !(await holds(here!.request, copy, from, base))) continue;
    if (!(await holds(there!.request, original, sha, 'main'))) continue;
    if (await holds(there!.request, original, sha, ancestor)) break;
    const holdsBoth = await holds(there!.request, original, ancestor, sha);
    return { shared: holdsBoth ? [sha] : [sha, ancestor], since: from };
  }
  return { shared: [ancestor], since: ancestor };
}

/** Where the offer starts from, and what has to change there for it to hold all that is offered. */
async function prepare(op: BringOffer | ReadOffer, context: OperationContext, repositories: Repositories) {
  const { copy } = repositories;
  const { request } = await context.app.forOwner(copy.owner);
  if (op.from !== undefined && !(await findCommit(request, copy, op.from)))
    return refused('denylist', 'the repository lacks the offered version');
  const base = op.from ?? (await mainHead(request, copy));
  const both = await sharedWith(repositories, context, { base, taken: op.taken });
  if (!both) return unrelated;
  const files = await distributeDesign(request, copy, base, DesignDocSchema.parse(JSON.parse(op.design)));
  const saves = op.from === undefined ? [] : await savedSince(request, copy, base);
  return { request, copy, base, files, saves, ...both, ancestor: both.shared[0]! };
}
type Prepared = Exclude<Awaited<ReturnType<typeof prepare>>, CommitResult>;

/** What never travels, as the original has it: workflows, and what belongs to one working copy. */
async function asBefore({ request, copy, base, ancestor }: Prepared): Promise<TreeEntry[]> {
  const [before, now] = await Promise.all(
    [ancestor, base].map(async (sha) => (await stateAt(request, copy, sha)).entries),
  );
  return changedPaths(before!, now!)
    .filter((path) => isAutomation(path) || excludedFromCopy(path))
    .map((path) => {
      const [was, is] = [before!, now!].map((entries) => entries.find((entry) => entry.path === path));
      const { mode, type } = (was ?? is)!;
      return { path, mode, type, sha: was?.sha ?? null };
    });
}

/**
 * One commit with all that is offered, on top of what the original has. The commits of the copy stay in the copy: they
 * can hold names of people and files that were taken out again (#4912).
 */
async function commitOffer(op: BringOffer, context: OperationContext, prepared: Prepared) {
  const { request, copy, base, files, saves, shared } = prepared;
  const before = (await commitOf(request, copy, base)).tree.sha;
  const own = files.map((file) => ({ mode: '100644', type: 'blob' as const, ...file }));
  const entries = [...own, ...saves, ...(await asBefore(prepared))];
  const tree = entries.length ? await createTree(request, copy, entries, before) : before;
  if (op.waiting !== undefined) {
    const waiting = await commitOf(request, copy, op.waiting);
    if (waiting.tree.sha === tree && String(waiting.parents.map(({ sha }) => sha)) === String(shared))
      return op.waiting;
  }
  return createCommit(request, copy, messageFor(base), tree, await context.app.identity(), shared);
}

/** Keeps the offered commit: without a branch GitHub may delete it. */
async function keepIn(request: GitHubRequest, { owner, name }: GameRepository, branch: string, sha: string) {
  const target = { owner, repo: name, sha };
  if ((await tipOf(request, { owner, name } as GameRepository, branch)) === undefined)
    await request('POST /repos/{owner}/{repo}/git/refs', { ...target, ref: `refs/heads/${branch}` });
  else await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ...target, ref: `heads/${branch}`, force: true });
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

/** An offer is a commit on a branch of the copy, brought into the original's repository beside everything there. */
export async function bringOffer(op: BringOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  const prepared = await prepare(op, context, repositories);
  if (!('base' in prepared)) return prepared;
  const sha = await commitOffer(op, context, prepared);
  if (sha !== op.waiting) {
    const verdict = await checkOffered(op, context, { copy, original, sha });
    if (!verdict.allowed) return { ok: false, verdict };
    await keepIn(prepared.request, copy, op.offer, sha);
  }
  const stays = original.visibility === 'public' && copy.visibility !== 'public';
  if (!stays && sha !== op.waiting)
    await carrier.bring({ ...copy, sha }, original, op.offer, await context.app.identity());
  return { ok: true, sha, contents: await offerContents(prepared), ...(stays ? { stays } : {}) };
}

/** What an offer of this would hold, for its maker to see before sending it. */
export async function readOffer(op: ReadOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const prepared = await prepare(op, context, repositories);
  if (!('base' in prepared)) return prepared;
  return { ok: true, sha: prepared.base, contents: await offerContents(prepared) };
}

export async function dropOffer(op: DropOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  await carrier.drop(original, op.offer);
  await removeBranch(context, copy, op.offer);
  return { ok: true, sha: op.offer };
}
