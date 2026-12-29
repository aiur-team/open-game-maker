import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GameRepositoryRecords } from '../src/game-repository-record.js';
import { GitHubRequestError } from '../src/github-request.js';
import type { OperationContext } from '../src/ops/context.js';
import { executeOperation } from '../src/ops/registry.js';
import { refused } from '../src/result.js';
import type { CommitOp } from '../src/types.js';
import { AccountGitHub, Killed } from './account-github.js';
import { contextWith } from './helpers.js';

const op = {
  kind: 'create_game',
  gameId: 'g_lantern',
  slug: 'lantern',
  templateRef: 'game-2d@1',
  visibility: 'private',
  ownRepository: true,
} satisfies CommitOp;
const MARKER = 'Open Game Maker game g_lantern';
const archive = Buffer.from([0, 255, 1, 254]);

let data: string;
let account: AccountGitHub;
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'game-repository-'));
  account = new AccountGitHub('studio');
});
afterEach(() => rmSync(data, { recursive: true, force: true }));

function context(
  accountType: 'Organization' | 'User' = 'Organization',
  overrides: Partial<OperationContext> = {},
): OperationContext {
  const base = contextWith(account.as('app'), overrides, {
    owner: 'studio',
    name: 'games',
    visibility: 'private',
    path: 'games/lantern',
    slug: 'lantern',
  });
  return {
    ...base,
    app: { ...base.app, forOwner: async () => ({ accountType, request: account.as('app') }) },
    ownRepositories: {
      records: new GameRepositoryRecords(data),
      render: async (_ref, { slug, repo }) => ({
        files: [
          { path: 'package.json', content: `{"name":"${slug}"}` },
          { path: 'README.md', content: `# ${repo}\n` },
          { path: 'vendor/core/a/gm-sdk.tgz', content: archive },
        ],
        labels: [{ name: 'agent:todo', color: '6f42c1', description: 'ready' }],
      }),
      asUser: account.as('user'),
      wait: async () => {},
    },
    ...overrides,
  };
}
const create = (ctx = context()) => executeOperation(op, ctx);
const mine = () => account.repositories.filter(({ description }) => description === MARKER);

function expectOneFinishedRepository(name: string) {
  expect(mine().map((repository) => repository.name)).toEqual([name]);
  expect(mine()[0]).toMatchObject({ private: true, default_branch: 'main' });
  expect([...mine()[0]!.labels].sort()).toEqual(['agent:todo', 'game:lantern']);
  expect([...account.files(name).keys()].sort()).toEqual(['README.md', 'package.json', 'vendor/core/a/gm-sdk.tgz']);
  expect(account.files(name).get('vendor/core/a/gm-sdk.tgz')).toEqual(archive);
  expect(account.files(name).get('README.md')!.toString()).toBe(`# studio/${name}\n`);
  // The commit GitHub starts with, then the template, once.
  const { commits, refs } = mine()[0]!;
  const head = commits.get(refs.get('main')!)!;
  expect(head.message).toContain('Game-Id: g_lantern');
  expect(commits.get(head.parents[0]!)).toMatchObject({ message: 'Initial commit', parents: [] });
}

describe('create_game with its own repository', () => {
  it('makes one private repository with the game marker, the template and the labels', async () => {
    const result = await create();
    expect(result).toEqual({
      ok: true,
      sha: account.get('lantern')!.refs.get('main'),
      repository: { owner: 'studio', name: 'lantern' },
    });
    expectOneFinishedRepository('lantern');
  });

  it('creates on an organization as the App and on a personal account as its owner', async () => {
    await create();
    expect(account.calls.filter(({ route }) => route.endsWith('/repos')).map(({ as, route }) => [as, route])).toEqual([
      ['app', 'POST /orgs/{org}/repos'],
    ]);
    account = new AccountGitHub('studio');
    rmSync(data, { recursive: true });
    await create(context('User'));
    expect(account.calls.filter(({ route }) => route.endsWith('/repos')).map(({ as, route }) => [as, route])).toEqual([
      ['user', 'POST /user/repos'],
    ]);
    expectOneFinishedRepository('lantern');
  });

  it('creates nothing on a personal account without its owner’s credential, or with someone else’s', async () => {
    const without = context('User');
    delete without.ownRepositories!.asUser;
    expect(await create(without)).toMatchObject({ ok: false });
    const other = context('User');
    other.ownRepositories!.asUser = new AccountGitHub('somebody').as('user');
    expect(await create(other)).toMatchObject({ ok: false });
    expect(account.repositories).toEqual([]);
  });

  it('takes the next free name and never touches a repository without its marker', async () => {
    const others = [
      account.add('Lantern', { description: 'mine' }),
      account.add('lantern-game', { description: 'Open Game Maker game g_lantern2' }),
    ];
    account.hidden.add('lantern-game-2');
    const before = structuredClone(others);
    expect(await create()).toMatchObject({ ok: true, repository: { name: 'lantern-game-3' } });
    expectOneFinishedRepository('lantern-game-3');
    expect(others).toEqual(before);
    const writes = account.calls.filter(
      ({ route, name }) => !route.startsWith('GET') && /^lantern(-game)?$/iu.test(name!),
    );
    expect(writes).toEqual([]);
  });
});

describe('a repository New Game cannot finish', () => {
  it('refuses a repository that carries the marker but is public', async () => {
    account.add('lantern', { description: MARKER, private: false });
    expect(await create()).toMatchObject({ ok: false });
    expect(account.repositories).toHaveLength(1);
  });

  it('puts the game on main when the account starts repositories on another branch', async () => {
    account.initialBranch = 'trunk';
    expect(await create()).toMatchObject({ ok: true });
    expectOneFinishedRepository('lantern');
  });

  it('leaves the template off main when the boundary refuses it, and finishes on a later try', async () => {
    const verdict = refused('secret', 'a key');
    const gate = { evaluate: async () => (verdict as { verdict: never }).verdict };
    expect(await create(context('Organization', { gate }))).toEqual(verdict);
    expect(account.files('lantern').size).toBe(0);
    expect(await create()).toMatchObject({ ok: true });
    expectOneFinishedRepository('lantern');
  });

  it('answers a repeated create with the same repository and commit, after later work on main', async () => {
    const first = await create();
    const repository = account.get('lantern')!;
    const request = account.as('worker');
    const { data: next } = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/commits', {
      repo: 'lantern',
      message: 'Build the first level',
      tree: 'work',
      parents: [repository.refs.get('main')],
    });
    repository.refs.set('main', next.sha);
    expect(await create()).toEqual(first);
    // Without the record, the commit is found again by its marker.
    rmSync(data, { recursive: true });
    expect(await create()).toEqual(first);
    expect(repository.refs.get('main')).toBe(next.sha);
    expect(mine()).toHaveLength(1);
  });

  it('does not try a second name while it cannot tell whether the first create happened', async () => {
    account.kill = { at: 1, when: 'after' };
    await expect(create()).rejects.toThrow(Killed);
    account.restart();
    // GitHub made the repository but does not show it yet.
    const [repository] = account.repositories.splice(0);
    account.hidden.add('lantern');
    await expect(create()).rejects.toThrow('cannot tell');
    expect(account.repositories).toEqual([]);
    account.hidden.clear();
    account.repositories.push(repository!);
    expect(await create()).toMatchObject({ ok: true, repository: { name: 'lantern' } });
    expectOneFinishedRepository('lantern');
  });

  it('stops on a refusal that is not about the name', async () => {
    const ctx = context();
    const app = account.as('app');
    ctx.app.forOwner = async () => ({
      accountType: 'Organization',
      request: async (route, parameters) => {
        if (route === 'POST /orgs/{org}/repos') throw new GitHubRequestError('github request failed', 403);
        return app(route, parameters);
      },
    });
    await expect(create(ctx)).rejects.toMatchObject({ status: 403 });
    expect(await create()).toMatchObject({ ok: true });
    expectOneFinishedRepository('lantern');
  });

  it('runs a create that is asked for again while it still works only once', async () => {
    const [first, second] = await Promise.all([create(), create()]);
    expect(first).toMatchObject({ ok: true, repository: { name: 'lantern' } });
    expect(second).toEqual(first);
    expect(account.calls.filter(({ route }) => route === 'POST /orgs/{org}/repos')).toHaveLength(1);
    expectOneFinishedRepository('lantern');
  });

  it('refuses a fork, which this setting does not cover', async () => {
    const fork = { ...op, from: { gameId: 'g_other', sha: 'a'.repeat(40) } };
    expect(await executeOperation(fork, context())).toMatchObject({ ok: false });
    expect(account.repositories).toEqual([]);
  });
});

describe('a service stopped during create_game', () => {
  describe.each(['before', 'after'] as const)('killed %s any request', (when) => {
    it.each(['Organization', 'User'] as const)('leaves one finished repository on a retry (%s)', async (type) => {
      for (const taken of [false, true]) {
        for (let at = 0; ; at += 1) {
          account = new AccountGitHub('studio');
          account.initialBranch = 'trunk';
          rmSync(data, { recursive: true, force: true });
          if (taken) account.add('lantern', { description: 'mine' });
          account.kill = { at, when };
          const outcome = await create(context(type)).catch((error: unknown) => error);
          account.restart();
          const finished = !(outcome instanceof Killed);
          expect(await create(context(type))).toMatchObject({ ok: true });
          expectOneFinishedRepository(taken ? 'lantern-game' : 'lantern');
          expect(account.repositories).toHaveLength(taken ? 2 : 1);
          if (finished) {
            expect(at).toBeGreaterThan(8);
            break;
          }
        }
      }
    });
  });
});

describe('archive_game_repository', () => {
  const own = (name: string) => ({
    resolve: async () => ({ owner: 'studio', name, visibility: 'private' as const, path: '', slug: 'lantern' }),
  });
  const archiveOp = (archived: boolean): CommitOp => ({ kind: 'archive_game_repository', gameId: op.gameId, archived });

  it('archives and reopens the repository New Game made', async () => {
    await create();
    const ctx = context('Organization', { repos: own('lantern') });
    expect(await executeOperation(archiveOp(true), ctx)).toEqual({ ok: true, sha: 'archived' });
    expect(account.get('lantern')!.archived).toBe(true);
    expect(await executeOperation(archiveOp(false), ctx)).toEqual({ ok: true, sha: 'active' });
    expect(account.get('lantern')!.archived).toBe(false);
  });

  it('leaves the shared repository and one without the marker alone', async () => {
    account.add('games');
    account.add('imported', { description: 'OGM import' });
    expect(await executeOperation(archiveOp(true), context())).toEqual({ ok: true, sha: 'unmarked' });
    const imported = context('Organization', { repos: own('imported') });
    expect(await executeOperation(archiveOp(true), imported)).toEqual({ ok: true, sha: 'unmarked' });
    expect(account.repositories.some(({ archived }) => archived)).toBe(false);
  });
});
