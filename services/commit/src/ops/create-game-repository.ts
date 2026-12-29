import { ROOT_GAME_PATH } from '@ogm/contracts';

import type { GameRepositoryRecord } from '../game-repository-record.js';
import { GitHubRequestError, NAME_TAKEN } from '../github-request.js';
import { normalizeCommitPath, normalizeGameSlug } from '../paths.js';
import { refused } from '../result.js';
import type { AuthenticatedGitHub, CommitResult, GitHubRequest } from '../types.js';
import type { OperationContext, OwnRepositories, RepositoryFile } from './context.js';
import { ensureGameLabel } from './create-game.js';
import { createCommit } from './git-data.js';
import { isMarked, readRepository, repositoryMarker, type RemoteRepository } from './marked-repository.js';
import type { ExtractCommitOp } from './operation-types.js';

type CreateOp = ExtractCommitOp<'create_game'>;
type Refusal = Extract<CommitResult, { ok: false }>;
type Run = {
  op: CreateOp;
  own: OwnRepositories;
  github: AuthenticatedGitHub;
  record: GameRepositoryRecord;
};

const MAX_NAMES = 20;
/** GitHub can take some seconds to show a new repository, and the App's token up to 30 to reach it. */
const REACH_WAITS_MS = [0, 1_000, 2_000, 5_000, 10_000, 20_000];

const refuse = (detail: string): Refusal => refused('denylist', detail) as Refusal;

/** The game's slug, then `<slug>-game`, then a number. */
const candidate = (slug: string, index: number): string => [slug, `${slug}-game`][index] ?? `${slug}-game-${index}`;

async function save(run: Run, change: Partial<GameRepositoryRecord>): Promise<void> {
  run.record = { ...run.record, ...change };
  await run.own.records.write(run.op.gameId, run.record);
}

async function eventually<T>(own: OwnRepositories, read: () => Promise<T | undefined>): Promise<T> {
  for (const wait of REACH_WAITS_MS) {
    if (wait > 0) await own.wait(wait);
    const value = await read();
    if (value !== undefined) return value;
  }
  throw new Error('the App cannot reach the new game repository yet');
}

/** The credential that may create here: an App installation in an organization, the owner's own on a personal account. */
async function creatorFor(run: Run): Promise<((body: Record<string, unknown>) => Promise<RemoteRepository>) | Refusal> {
  const { owner } = run.record;
  if (run.github.accountType === 'Organization')
    return async (body) =>
      (await run.github.request<RemoteRepository>('POST /orgs/{org}/repos', { org: owner, ...body })).data;
  const { asUser } = run.own;
  if (!asUser) return refuse('OGM_REPOSITORY_CREATE_TOKEN is not set, and a personal account needs it');
  const { data } = await asUser<{ login: string }>('GET /user');
  if (data.login.toLowerCase() !== owner.toLowerCase())
    return refuse('OGM_REPOSITORY_CREATE_TOKEN belongs to another account');
  return async (body) => (await asUser<RemoteRepository>('POST /user/repos', body)).data;
}

const nameTaken = (error: unknown) =>
  error instanceof GitHubRequestError && error.status === 422 && error.message === NAME_TAKEN;

/**
 * Finds the game's repository or creates it. A name is given up only when it is certain that its repository is not this
 * game's: after a stop during a create, a name GitHub calls taken but does not show may be our own.
 */
async function reserveRepository(run: Run): Promise<RemoteRepository | Refusal> {
  const { op, own } = run;
  const { owner } = run.record;
  const look = () => readRepository(run.github.request, owner, run.record.name);
  const checked = (remote: RemoteRepository) =>
    remote.private === true && !remote.fork && (run.record.id === undefined || run.record.id === remote.id)
      ? remote
      : refuse('the game repository is not the private one New Game made');
  const mine = (remote: RemoteRepository) => isMarked(remote, owner, run.record.name, op.gameId);

  if (run.record.id !== undefined) {
    const remote = await eventually(own, look);
    return mine(remote) ? checked(remote) : refuse('the game repository no longer carries its marker');
  }
  let create: Awaited<ReturnType<typeof creatorFor>> | undefined;
  const names = Array.from({ length: MAX_NAMES }, (_, index) => candidate(op.slug, index));
  // A game renamed since keeps the name reserved first.
  for (const name of [run.record.name, ...names.slice(names.indexOf(run.record.name) + 1)]) {
    if (name !== run.record.name) await save(run, { name, step: 'reserved' });
    const existing = await look();
    if (existing && mine(existing)) return checked(existing);
    if (existing) continue;
    create ??= await creatorFor(run);
    if (typeof create !== 'function') return create;
    const askedBefore = run.record.step === 'creating';
    await save(run, { step: 'creating' });
    try {
      const body = { name, description: repositoryMarker(op.gameId), private: true, auto_init: true };
      const created = await create(body);
      return mine(created) ? checked(created) : refuse('GitHub created another repository than asked');
    } catch (error) {
      if (!nameTaken(error)) throw error;
      const found = await look();
      if (found && mine(found)) return checked(found);
      if (!found && askedBefore) throw new Error('cannot tell whose repository has this name yet', { cause: error });
    }
  }
  return refuse('no free repository name for this game');
}

/** The first page of `main`, once the App can read it. Git data calls fail on a repository without a commit. */
async function mainHistory(run: Run, remote: RemoteRepository) {
  const { request } = run.github;
  const at = { owner: run.record.owner, repo: run.record.name };
  return eventually(run.own, async () => {
    try {
      const { default_branch: branch } = (await readRepository(request, at.owner, at.repo)) ?? remote;
      if (branch !== 'main')
        await request('POST /repos/{owner}/{repo}/branches/{branch}/rename', { ...at, branch, new_name: 'main' });
      const { data } = await request<{ sha: string; commit: { message: string } }[]>(
        'GET /repos/{owner}/{repo}/commits',
        { ...at, sha: 'main', per_page: 100 },
      );
      return data.length > 0 ? data : undefined;
    } catch (error) {
      if (error instanceof GitHubRequestError && (error.status === 404 || error.status === 409)) return undefined;
      throw error;
    }
  });
}

async function treeOf(request: GitHubRequest, at: { owner: string; repo: string }, files: RepositoryFile[]) {
  const entries = [];
  for (const { path: raw, content, mode = '100644' } of files) {
    const path = normalizeCommitPath(raw);
    if (typeof content === 'string') {
      entries.push({ path, mode, type: 'blob', content });
      continue;
    }
    const { data } = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/blobs', {
      ...at,
      content: Buffer.from(content).toString('base64'),
      encoding: 'base64',
    });
    entries.push({ path, mode, type: 'blob', sha: data.sha });
  }
  const { data } = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/trees', {
    ...at,
    tree: entries,
  });
  return data.sha;
}

/** Puts the template on `main` in one commit, or finds the commit that already did. */
async function commitTemplate(
  run: Run,
  context: OperationContext,
  remote: RemoteRepository,
  files: RepositoryFile[],
): Promise<string | Refusal> {
  const { op, github } = run;
  const { owner, name } = run.record;
  const at = { owner, repo: name };
  const marker = `Game-Id: ${op.gameId}`;
  const history = await mainHistory(run, remote);
  const existing = history.find(({ commit }) => commit.message.split(/\r?\n/u).includes(marker));
  if (existing) return existing.sha;
  if (history.length !== 1) return refuse('the game repository holds work but not its first commit');

  const tree = await treeOf(github.request, at, files);
  const message = `chore: add game ${op.slug}\n\n${marker}`;
  const identity = await context.app.identity();
  const sha = await createCommit(github.request, { owner, name }, message, tree, identity, [history[0]!.sha]);
  const verdict = await context.gate.evaluate({
    kind: op.kind,
    gameId: op.gameId,
    repository: { owner, name, visibility: 'private', slug: op.slug },
    targetVisibility: 'private',
    sha,
    gamePath: ROOT_GAME_PATH,
  });
  if (!verdict.allowed) return { ok: false, verdict };
  await github.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ...at, ref: 'heads/main', sha, force: false });
  return sha;
}

const running = new Map<string, Promise<CommitResult>>();

/**
 * Makes a private repository for one new game (#4708). The API can ask again while a slow create still runs; two at once
 * could each take a name, so the second waits for the first one's answer.
 */
export function createGameRepository(op: CreateOp, context: OperationContext): Promise<CommitResult> {
  const current = running.get(op.gameId);
  if (current) return current;
  const next = makeRepository(op, context).finally(() => running.delete(op.gameId));
  running.set(op.gameId, next);
  return next;
}

/** Every step first looks at what is already there, so a create that stopped anywhere continues with one repository. */
async function makeRepository(op: CreateOp, context: OperationContext): Promise<CommitResult> {
  const own = context.ownRepositories;
  if (!own) return refuse('this service cannot make game repositories');
  if (op.from) return refuse('a fork gets no repository of its own yet');
  const stored = await own.records.read(op.gameId);
  // A game without a repository resolves to the instance's, whose account the new one belongs to.
  const owner = stored?.owner ?? (await context.repos.resolve(op.gameId)).owner;
  const record = stored ?? { owner, name: candidate(normalizeGameSlug(op.slug), 0), step: 'reserved' as const };
  const run: Run = { op, own, github: await context.app.forOwner(owner), record };
  if (!stored) await save(run, {});

  const remote = await reserveRepository(run);
  if ('ok' in remote) return remote;
  if (run.record.id === undefined) await save(run, { step: 'created', id: remote.id });

  const { name } = run.record;
  const { files, labels } = await own.render(op.templateRef, { slug: op.slug, repo: `${owner}/${name}` });
  if (run.record.sha === undefined) {
    const sha = await commitTemplate(run, context, remote, files);
    if (typeof sha !== 'string') return sha;
    await save(run, { step: 'committed', sha });
  }
  for (const label of labels) await ensureLabel(run.github.request, { owner, repo: name }, label);
  await ensureGameLabel(run.github.request, { owner, name, visibility: 'private', path: '', slug: op.slug }, op.slug);
  return { ok: true, sha: run.record.sha!, repository: { owner, name } };
}

async function ensureLabel(request: GitHubRequest, at: { owner: string; repo: string }, label: object): Promise<void> {
  try {
    await request('POST /repos/{owner}/{repo}/labels', { ...at, ...label });
  } catch (error) {
    // 422 means the label is already there.
    if (!(error instanceof GitHubRequestError) || error.status !== 422) throw error;
  }
}
