import { DesignDocSchema, isEditorSave, ROOT_GAME_PATH } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { ontoLine, type Moved, type OfferCarrier } from '../offer-carrier.js';
import { refused } from '../result.js';
import type { BoundaryVerdict, CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { distributeDesign } from './distribute-design.js';
import { holds } from '../source/commit-place.js';
import { changedPaths, readGameFolder } from './game-folder.js';
import { createCommit, createTree, type TreeEntry } from './git-data.js';
import { isAutomation, travels } from './merge-files.js';
import { digestOf, offerContents, stateAt, withChanges, type Side } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { statusOf, tipOf } from './save-version.js';
import { findCommit, keepOffered, offeredHere, storedCommit } from './stored-commit.js';
import { checkOffered } from './take-offer.js';
import { keptFromPublic } from './unreleased-work.js';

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
    await request<{ message: string; tree: { sha: string }; parents: { sha: string }[] }>(route, {
      owner,
      repo: name,
      commit_sha: sha,
    })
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

const sideAt = async (request: GitHubRequest, repository: GameRepository, sha: string): Promise<Side> => ({
  ...{ request, repository },
  state: await stateAt(request, repository, sha),
});

/** The copy's maker can write all of the copy, so what it says of a commit counts only when the files agree. */
const sameFiles = (one: Side, other: Side) =>
  !changedPaths(one.state.entries, other.state.entries).some((path) => travels(path));

/** One commit that both have. A copy without the original's history has another one with the same files for it. */
type Both = { there: string; here: string };
type Shared = {
  /** What both have: the last commit first. */
  shared: Both[];
  /** The commit of the copy that the original has the contents of. */
  since: string;
};

/** Where the copy started; undefined when it isn't known to be a copy of this original. */
async function startOf(
  { copy, original, carrier }: Repositories,
  context: OperationContext,
  { gameId, base }: { gameId: string; base: string },
): Promise<Both | undefined> {
  const ancestor = await carrier.ancestor({ ...copy, sha: base }, original);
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

async function sharedWith(
  repositories: Repositories,
  context: OperationContext,
  { gameId, base, taken = [] }: { gameId: string; base: string; taken?: string[] | undefined },
): Promise<Shared | undefined> {
  const { copy, original } = repositories;
  const start = await startOf(repositories, context, { gameId, base });
  if (!start) return undefined;
  const [here, there] = await Promise.all([copy, original].map(async ({ owner }) => context.app.forOwner(owner)));
  for (const sha of taken) {
    const own = await offeredHere(here!.request, copy, sha);
    if (!own) continue;
    const from = madeFrom((await findCommit(there!.request, original, sha))?.message ?? '');
    if (!from || !(await holds(here!.request, copy, from, base))) continue;
    if (!(await holds(there!.request, original, sha, 'main'))) continue;
    if (await holds(there!.request, original, sha, start.there)) break;
    if (own !== sha && !sameFiles(await sideAt(there!.request, original, sha), await sideAt(here!.request, copy, own)))
      continue;
    const last = { there: sha, here: own };
    const holdsBoth = await holds(there!.request, original, start.there, sha);
    return { shared: holdsBoth ? [last] : [last, start], since: from };
  }
  return { shared: [start], since: start.here };
}

/** Where the offer starts from, and what has to change there for it to hold all that is offered. */
async function prepare(op: BringOffer | ReadOffer, context: OperationContext, repositories: Repositories) {
  const { copy, original } = repositories;
  const { request } = await context.app.forOwner(copy.owner);
  if (op.from !== undefined && !(await findCommit(request, copy, op.from)))
    return refused('denylist', 'the repository lacks the offered version');
  const base = op.from ?? (await mainHead(request, copy));
  const both = await sharedWith(repositories, context, { gameId: op.gameId, base, taken: op.taken });
  if (!both) return unrelated;
  const files = await distributeDesign(request, copy, base, DesignDocSchema.parse(JSON.parse(op.design)));
  const saves = op.from === undefined ? [] : await savedSince(request, copy, base);
  const [last] = both.shared as [Both];
  const theirs = await context.app.forOwner(original.owner);
  const [before, started, now] = await Promise.all([
    sideAt(theirs.request, original, last.there),
    sideAt(request, copy, last.here),
    sideAt(request, copy, base),
  ]);
  const after = { ...now, state: withChanges(now.state, { files, saves }) };
  return { request, copy, base, files, saves, ...both, before, started, after };
}
type Prepared = Exclude<Awaited<ReturnType<typeof prepare>>, CommitResult>;

/** What never travels, as the original has it: workflows, and what belongs to one working copy. */
function asBefore({ started, after }: Prepared): TreeEntry[] {
  const [before, now] = [started.state.entries, after.state.entries];
  return changedPaths(before, now)
    .filter((path) => !travels(path))
    .map((path) => {
      const [was, is] = [before, now].map((entries) => entries.find((entry) => entry.path === path));
      const { mode, type } = (was ?? is)!;
      return { path, mode, type, sha: was?.sha ?? null };
    });
}

/** What the makers of both games read about the offer: its files, and the copy's workflows, which stay behind. */
function contentsOf(prepared: Prepared, files: string[]) {
  const { started, after } = prepared;
  const automation = changedPaths(started.state.entries, after.state.entries).filter(isAutomation);
  return offerContents({ ...prepared, changed: [...files, ...automation].sort() });
}

/**
 * One commit with all that is offered, on top of what the original has. The commits of the copy stay in the copy: they
 * can hold names of people and files that were taken out again (#4912).
 */
async function commitOffer(op: BringOffer, context: OperationContext, prepared: Prepared) {
  const { request, copy, base, files, saves, shared } = prepared;
  const before = (await commitOf(request, copy, base)).tree.sha;
  const drafts = files.map((file) => ({ mode: '100644', type: 'blob' as const, ...file }));
  const entries = [...drafts, ...saves, ...asBefore(prepared)];
  const tree = entries.length ? await createTree(request, copy, entries, before) : before;
  const parents = shared.map(({ here }) => here);
  const onto = shared.every(({ here, there }) => here === there) ? '' : ontoLine(shared.map(({ there }) => there));
  const own = op.waiting && (await offeredHere(request, copy, op.waiting));
  if (own) {
    const waiting = await commitOf(request, copy, own);
    const says = waiting.message.trim();
    const from = madeFrom(says.slice(0, says.length - onto.length));
    const same = from && says === messageFor(from) + onto && waiting.tree.sha === tree;
    if (same && String(waiting.parents.map(({ sha }) => sha)) === String(parents)) return own;
  }
  return createCommit(request, copy, messageFor(base) + onto, tree, await context.app.identity(), parents);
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
  const kept = keptFromPublic(copy, op.unreleased);
  if (kept) return kept;
  const prepared = await prepare(op, context, repositories);
  if (!('base' in prepared)) return prepared;
  const { request } = prepared;
  const here = await commitOffer(op, context, prepared);
  const stays = original.visibility === 'public' && copy.visibility !== 'public';
  let verdict: BoundaryVerdict | undefined;
  const to = async (moved: Moved) => {
    if (moved.sha === op.waiting) return undefined;
    verdict = await checkOffered(op, context, { copy, original, sha: here, moved });
    if (!verdict.allowed) return undefined;
    await keepIn(request, copy, op.offer, here);
    return stays ? undefined : op.offer;
  };
  const { sha, changes } = await carrier.bring({ ...copy, sha: here }, original, {
    ...{ identity: await context.app.identity(), to },
  });
  if (verdict && !verdict.allowed) return { ok: false, verdict };
  if (sha !== here) await keepOffered(request, copy, sha, here);
  const contents = await contentsOf(
    prepared,
    changes.map(({ path }) => path),
  );
  return { ok: true, sha, contents: { ...contents, digest: digestOf(changes) }, ...(stays ? { stays } : {}) };
}

/** What an offer of this would hold, for its maker to see before sending it. */
export async function readOffer(op: ReadOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const prepared = await prepare(op, context, repositories);
  if (!('base' in prepared)) return prepared;
  const { before, after } = prepared;
  const files = changedPaths(before.state.entries, after.state.entries).filter(travels);
  return { ok: true, sha: prepared.base, contents: await contentsOf(prepared, files) };
}

export async function dropOffer(op: DropOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  await carrier.drop(original, op.offer);
  await removeBranch(context, copy, op.offer);
  return { ok: true, sha: op.offer };
}
