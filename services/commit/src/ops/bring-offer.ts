import { DesignDocSchema, isEditorSave, ROOT_GAME_PATH } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { ontoLine, type Moved } from '../offer-carrier.js';
import { refused } from '../result.js';
import type { BoundaryVerdict, CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { distributeDesign } from './distribute-design.js';
import { changedPaths, readGameFolder } from './game-folder.js';
import { createCommit, createTree, type TreeEntry } from './git-data.js';
import { knownAt, newsIn } from './known-states.js';
import { isAutomation, travels } from './merge-files.js';
import { madeFrom } from './exchange-messages.js';
import { sharedWith, sideAt, unrelated, type Both, type Repositories } from './exchanged.js';
import { digestOf, offerContents, withChanges, type State } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { statusOf, tipOf } from './save-version.js';
import { findCommit, keepOffered, offeredHere } from './stored-commit.js';
import { checkOffered } from './take-offer.js';
import { keptFromPublic } from './unreleased-work.js';

type BringOffer = ExtractCommitOp<'bring_offer'>;
type ReadOffer = ExtractCommitOp<'read_offer'>;
type DropOffer = ExtractCommitOp<'drop_offer'>;

const nameOf = ({ owner, name }: GameRepository) => `${owner}/${name}`.toLowerCase();

/** Undefined when one of them has no repository of its own: then nothing of one can be brought into the other. */
export async function repositoriesOf(
  op: { gameId: string; copyId: string },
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

const messageFor = (from: string) => `offer: what is offered\n\nOffered-From: ${from}`;

/** Where the offer starts from, and what has to change there for it to hold all that is offered. */
async function prepare(op: BringOffer | ReadOffer, context: OperationContext, repositories: Repositories) {
  const { copy, original } = repositories;
  const { request } = await context.app.forOwner(copy.owner);
  if (op.from !== undefined && !(await findCommit(request, copy, op.from)))
    return refused('denylist', 'the repository lacks the offered version');
  const base = op.from ?? (await mainHead(request, copy));
  const both = await sharedWith(repositories, context, {
    ...{ gameId: op.gameId, base, until: 'main', first: 'takeover' },
    ...{ taken: op.taken, takeovers: op.takeovers },
  });
  if (!both) return unrelated;
  const files = await distributeDesign(request, copy, base, DesignDocSchema.parse(JSON.parse(op.design)));
  const saves = op.from === undefined ? [] : await savedSince(request, copy, base);
  const [last] = both.shared as [Both];
  const theirs = await context.app.forOwner(original.owner);
  const there = { request: theirs.request, repository: original };
  const [known, started, now] = await Promise.all([
    knownAt(
      there,
      both.shared.map((each) => each.there),
      false,
    ),
    sideAt(request, copy, last.here),
    sideAt(request, copy, base),
  ]);
  const after = { ...now, state: withChanges(now.state, { files, saves }) };
  const [state, ...others] = known.last as [State, ...State[]];
  const news = newsIn(known, after.state).filter(travels);
  return {
    request,
    copy,
    base,
    files,
    saves,
    ...both,
    before: { ...there, state },
    known: others,
    news,
    started,
    after,
  };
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
function contentsOf(prepared: Prepared) {
  const { started, after, news } = prepared;
  const automation = changedPaths(started.state.entries, after.state.entries).filter(isAutomation);
  return offerContents({ ...prepared, changed: [...news, ...automation].sort() });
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
  const contents = await contentsOf(prepared);
  return { ok: true, sha, contents: { ...contents, digest: digestOf(changes) }, ...(stays ? { stays } : {}) };
}

/** What an offer of this would hold, for its maker to see before sending it. */
export async function readOffer(op: ReadOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const prepared = await prepare(op, context, repositories);
  if (!('base' in prepared)) return prepared;
  return { ok: true, sha: prepared.base, contents: await contentsOf(prepared) };
}

export async function dropOffer(op: DropOffer, context: OperationContext): Promise<CommitResult> {
  const repositories = await repositoriesOf(op, context);
  if (!repositories) return unrelated;
  const { copy, original, carrier } = repositories;
  await carrier.drop(original, op.offer);
  await removeBranch(context, copy, op.offer);
  return { ok: true, sha: op.offer };
}
