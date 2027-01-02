import { ROOT_GAME_PATH } from '@ogm/contracts';
import { LABELS } from '@ogm/game-repo-template';

import type { GameRepositoryRecord } from '../game-repository-record.js';
import { GitHubRequestError, NAME_TAKEN } from '../github-request.js';
import { normalizeCommitPath, normalizeGameSlug } from '../paths.js';
import { allowed, refused } from '../result.js';
import type { AuthenticatedGitHub, CommitResult, GitHubRequest } from '../types.js';
import type { OperationContext, OwnRepositories, RepositoryFile } from './context.js';
import { ensureGameLabel } from './create-game.js';
import type { ForkSource } from './fork-source.js';
import { excludedFromCopy } from './game-folder.js';
import { createCommit, createTree } from './git-data.js';
import { isMarked, readRepository, repositoryMarker, type RemoteRepository } from './marked-repository.js';
import type { ExtractCommitOp } from './operation-types.js';

type CreateOp = ExtractCommitOp<'create_game'>;
export type Refusal = Extract<CommitResult, { ok: false }>;
type Run = {
  op: CreateOp;
  own: OwnRepositories;
  github: AuthenticatedGitHub;
  record: GameRepositoryRecord;
};

const MAX_NAMES = 20;
/** GitHub can take some seconds to show a new repository, and the App's token up to 30 to reach it. */
const REACH_WAITS_MS = [0, 1_000, 2_000, 5_000, 10_000, 20_000];

export const refuse = (detail: string, path?: string): Refusal => refused('denylist', detail, path) as Refusal;
export const NOT_SET_UP =
  'This studio can’t make a repository for the game yet. Whoever runs it has to set that up first.';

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
async function creatorFor(
  owner: string,
  github: AuthenticatedGitHub,
  { asUser }: Pick<OwnRepositories, 'asUser'>,
): Promise<((body: Record<string, unknown>) => Promise<RemoteRepository>) | Refusal> {
  if (github.accountType === 'Organization')
    return async (body) =>
      (await github.request<RemoteRepository>('POST /orgs/{org}/repos', { org: owner, ...body })).data;
  if (!asUser) return refuse(NOT_SET_UP, 'OGM_REPOSITORY_CREATE_TOKEN is not set');
  const { data } = await asUser<{ login: string }>('GET /user');
  if (data.login.toLowerCase() !== owner.toLowerCase())
    return refuse(NOT_SET_UP, 'OGM_REPOSITORY_CREATE_TOKEN is of another account');
  return async (body) => (await asUser<RemoteRepository>('POST /user/repos', body)).data;
}

/** Whether a copy could get a repository of its own on this account, asked before anyone presses Fork (#5161). */
export async function mayCreateRepository(
  owner: string,
  { app, ownRepositories }: Pick<OperationContext, 'app' | 'ownRepositories'>,
): Promise<boolean> {
  if (!ownRepositories) return false;
  const github = await app.forOwner(owner);
  if (github.accountType === 'Organization') {
    if (!app.administers) throw new Error('the permissions of the App are unknown');
    return app.administers(owner);
  }
  try {
    return typeof (await creatorFor(owner, github, ownRepositories)) === 'function';
  } catch (error) {
    /* The account's credential ran out or was taken back. */
    if (error instanceof GitHubRequestError && error.status === 401) return false;
    throw error;
  }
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
    create ??= await creatorFor(owner, run.github, own);
    if (typeof create !== 'function') return create;
    const askedBefore = run.record.step === 'creating';
    await save(run, { step: 'creating' });
    try {
      const body = { name, description: repositoryMarker(op.gameId), private: true, auto_init: true };
      const created = await create(body);
      return mine(created) ? checked(created) : refuse('GitHub created another repository than asked');
    } catch (error) {
      if (op.from && error instanceof GitHubRequestError && error.status === 403)
        return refuse(NOT_SET_UP, 'GitHub refused to create a repository (403)');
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

/** A public repository of someone else, at one commit. */
export type Upstream = { owner: string; name: string; sha: string };
type FirstCommit = { subject: string; tree: string; parents: string[] };

/**
 * The original's release without what stays with a working copy: on top of its own history, or with nothing before it
 * when the copy may not have that.
 */
async function forkedCommit(run: Run, context: OperationContext, source: ForkSource): Promise<FirstCommit> {
  const { op, own, github } = run;
  const { owner, name } = run.record;
  const { repository } = source;
  const { request } = await context.app.forOwner(repository.owner);
  const permissions = 'GET /repos/{owner}/{repo}/actions/permissions';
  const { data } = await request<{ enabled: boolean }>(permissions, { owner: repository.owner, repo: repository.name });
  /* An import turns off the workflows that came with the game; they must not run in the copy either. */
  if (!data.enabled)
    await github.request('PUT /repos/{owner}/{repo}/actions/permissions', { owner, repo: name, enabled: false });
  const left = source.entries.filter(({ path }) => excludedFromCopy(path));
  const original = `${op.from!.gameId}@${op.from!.sha}`;
  /* Offers from a copy without the history start from the commit named here (offer-carrier.ts). */
  const subject = `fork: ${original}\n\nForked-From: ${original}`;
  const { sha, pastLeft } = await own.copyHistory(
    { ...repository, gameId: op.from!.gameId, sha: source.sha },
    { owner, name },
    { without: left.map(({ path }) => path), message: subject, identity: await context.app.identity() },
  );
  const commit = await eventually(own, () => readCommit(github.request, { owner, repo: name }, sha));
  if (pastLeft) {
    await save(run, { pastLeft });
    return { subject, tree: commit.tree.sha, parents: [] };
  }
  const tree = left.length
    ? await createTree(
        github.request,
        { owner, name },
        left.map(({ path, mode, type }) => ({ path, mode, type, sha: null })),
        commit.tree.sha,
      )
    : commit.tree.sha;
  return { subject, tree, parents: [sha] };
}

/** An organization can turn workflows off for everyone, and then GitHub may refuse to turn them off here. */
async function turnActionsOff(request: GitHubRequest, at: { owner: string; repo: string }): Promise<void> {
  try {
    await request('PUT /repos/{owner}/{repo}/actions/permissions', { ...at, enabled: false });
  } catch (error) {
    if (!(error instanceof GitHubRequestError) || ![403, 409, 422].includes(error.status ?? 0)) throw error;
    const { data } = await request<{ enabled: boolean }>('GET /repos/{owner}/{repo}/actions/permissions', at);
    if (data.enabled !== false) throw error;
  }
}

/** Someone else's game as it is, with its history below one commit that says where it came from. */
async function importedCommit(run: Run, upstream: Upstream): Promise<FirstCommit> {
  const { own, github } = run;
  const { owner, name } = run.record;
  const at = { owner, repo: name };
  /* The workflows that come with the game must not run here. */
  await turnActionsOff(github.request, at);
  await own.copyUpstream(upstream, { owner, name });
  const commit = await eventually(own, () => readCommit(github.request, at, upstream.sha));
  const subject = `import: ${upstream.owner}/${upstream.name}@${upstream.sha}`;
  return { subject, tree: commit.tree.sha, parents: [upstream.sha] };
}

async function readCommit(request: GitHubRequest, at: { owner: string; repo: string }, sha: string) {
  try {
    const route = 'GET /repos/{owner}/{repo}/git/commits/{commit_sha}';
    return (await request<{ tree: { sha: string } }>(route, { ...at, commit_sha: sha })).data;
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return undefined;
    throw error;
  }
}

/** Puts the game on `main` in one commit, or finds the commit that already did. */
async function commitGame(
  run: Run,
  context: OperationContext,
  remote: RemoteRepository,
  first: (initial: string) => Promise<FirstCommit>,
): Promise<string | Refusal> {
  const { op, github } = run;
  const { owner, name } = run.record;
  const at = { owner, repo: name };
  const marker = `Game-Id: ${op.gameId}`;
  const history = await mainHistory(run, remote);
  const existing = history.find(({ commit }) => commit.message.split(/\r?\n/u).includes(marker));
  if (existing) return existing.sha;
  if (history.length !== 1) return refuse('the game repository holds work but not its first commit');

  const { subject, tree, parents } = await first(history[0]!.sha);
  const message = `${subject}${op.from ? '\n' : '\n\n'}${marker}`;
  const identity = await context.app.identity();
  const sha = await createCommit(github.request, { owner, name }, message, tree, identity, parents);
  /* An import is not our game yet: it is private, and the gate checks it before anything is merged or released. */
  const verdict = op.importFrom
    ? allowed()
    : await context.gate.evaluate({
        kind: op.kind,
        gameId: op.gameId,
        repository: { owner, name, visibility: 'private', slug: op.slug },
        targetVisibility: 'private',
        sha,
        gamePath: ROOT_GAME_PATH,
      });
  if (!verdict.allowed) {
    /* A refused fork is not tried again, so nobody would come back to its repository. */
    if (op.from) await github.request('PATCH /repos/{owner}/{repo}', { ...at, archived: true });
    return { ok: false, verdict };
  }
  /* A fork's or an import's history does not start at the commit GitHub made; only that one is on main, as checked above. */
  const force = op.from !== undefined || op.importFrom !== undefined;
  await github.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ...at, ref: 'heads/main', sha, force });
  return sha;
}

/**
 * Makes a private repository for one new game (#4708), for a fork of `source` (#4714) or for an import (#4030). Every
 * step first looks at what is already there, so a create that stopped anywhere continues with the same repository. The
 * server runs one create per game at a time.
 */
export async function createGameRepository(
  op: CreateOp,
  context: OperationContext,
  source?: ForkSource | Upstream,
): Promise<CommitResult> {
  const own = context.ownRepositories;
  if (!own) return refuse('this service cannot make game repositories');
  if (op.from && !source) return refuse('a fork gets the kind of place its original has');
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
  const { files, labels } =
    source || op.importFrom
      ? { files: [], labels: LABELS }
      : await own.render(op.templateRef, { slug: op.slug, repo: `${owner}/${name}` });
  if (run.record.sha === undefined) {
    const sha = await commitGame(run, context, remote, async (initial) =>
      source
        ? await ('entries' in source ? forkedCommit(run, context, source) : importedCommit(run, source))
        : {
            subject: `chore: add game ${op.slug}`,
            tree: await treeOf(run.github.request, { owner, repo: name }, files),
            parents: [initial],
          },
    );
    if (typeof sha !== 'string') return sha;
    await save(run, { step: 'committed', sha });
  }
  for (const label of labels) await ensureLabel(run.github.request, { owner, repo: name }, label);
  await ensureGameLabel(run.github.request, { owner, name, visibility: 'private', path: '', slug: op.slug }, op.slug);
  const { pastLeft } = run.record;
  return { ok: true, sha: run.record.sha!, repository: { owner, name }, ...(pastLeft ? { pastLeft } : {}) };
}

async function ensureLabel(request: GitHubRequest, at: { owner: string; repo: string }, label: object): Promise<void> {
  try {
    await request('POST /repos/{owner}/{repo}/labels', { ...at, ...label });
  } catch (error) {
    // 422 means the label is already there.
    if (!(error instanceof GitHubRequestError) || error.status !== 422) throw error;
  }
}
