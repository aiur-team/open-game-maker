import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppNotInstalledError } from '../src/auth/app.js';
import { CopyRefusedError, CopyTooLargeError } from '../src/copy-history.js';
import { GameRepositoryRecords } from '../src/game-repository-record.js';
import { GitHubRequestError } from '../src/github-request.js';
import type { OperationContext } from '../src/ops/context.js';
import { executeOperation } from '../src/ops/registry.js';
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
  importFrom: 'someone/lantern-game',
} satisfies CommitOp;
const HEAD = 'c'.repeat(40);
const view = {
  ...{ full_name: 'Someone/Lantern-Game', private: false, visibility: 'public', description: 'Light', size: 900 },
  ...{ stargazers_count: 4, fork: false, archived: false, license: null, default_branch: 'trunk' },
};

let data: string;
let account: AccountGitHub;
function restart() {
  data = mkdtempSync(join(tmpdir(), 'import-repository-'));
  account = new AccountGitHub('studio');
  account.others.set('someone/lantern-game', { view, head: HEAD });
}
beforeEach(restart);
afterEach(() => rmSync(data, { recursive: true, force: true }));

function context(accountType: 'Organization' | 'User' = 'Organization'): OperationContext {
  const base = contextWith(account.as('app'), {
    // What the original holds is no reason to refuse the private copy.
    gate: { evaluate: async () => Promise.reject(new Error('an import is not checked like our own game')) },
  });
  return {
    ...base,
    app: { ...base.app, forOwner: async () => ({ accountType, request: account.as('app') }) },
    repos: {
      resolve: async () => ({
        owner: 'studio',
        name: 'games',
        visibility: 'private',
        path: 'games/lantern',
        slug: 'lantern',
      }),
    },
    ownRepositories: {
      records: new GameRepositoryRecords(data),
      render: async () => Promise.reject(new Error('an import needs no template')),
      copyHistory: async () => Promise.reject(new Error('not a copy of our own game')),
      copyUpstream: async (from, to) => {
        expect(from).toEqual({ owner: 'Someone', name: 'Lantern-Game', sha: HEAD });
        const copy = account.get(to.name)!;
        expect(copy.actions).toBe(false);
        copy.commits.set(HEAD, { sha: HEAD, message: 'Their work', tree: 'their-tree', parents: [] });
      },
      asUser: account.as('user'),
      wait: async () => {},
    },
  };
}
const run = (ctx = context()) => executeOperation(op, ctx);

function expectFinishedCopy() {
  expect(account.repositories).toHaveLength(1);
  const copy = account.get('lantern')!;
  expect(copy).toMatchObject({ private: true, actions: false, description: 'Open Game Maker game g_lantern' });
  const head = copy.commits.get(copy.refs.get('main')!)!;
  expect(head).toMatchObject({ tree: 'their-tree', parents: [HEAD] });
  expect(head.message).toBe(`import: Someone/Lantern-Game@${HEAD}\n\nGame-Id: g_lantern`);
  expect([...copy.collaborators]).toEqual([['builder-bot', 'push']]);
  expect(copy.labels).toContain('game:lantern');
}

describe('an import from a public repository', () => {
  it.each(['Organization', 'User'] as const)(
    'makes one private copy with the history and lets the agent account in (%s)',
    async (type) => {
      const result = await run(context(type));
      expect(result).toMatchObject({ ok: true, repository: { owner: 'studio', name: 'lantern' } });
      expectFinishedCopy();
      const invited = account.calls.find(({ route }) => route.startsWith('PUT') && route.includes('collaborators'));
      expect(invited?.as).toBe(type === 'User' ? 'user' : 'app');
    },
  );

  it.each([403, 409])('goes on when the organization has already turned workflows off (%i)', async (status) => {
    account.actionsPolicy = { enabled: false, status };
    expect(await run()).toMatchObject({ ok: true });
    expectFinishedCopy();
  });

  it('answers a repeat with the same copy, also when the original is gone', async () => {
    const first = await run();
    account.others.clear();
    expect(await run()).toEqual(first);
    expectFinishedCopy();
  });

  it('goes on where it stopped, at whatever request that was', async () => {
    for (const when of ['before', 'after'] as const) {
      for (let at = 0; ; at += 1) {
        rmSync(data, { recursive: true, force: true });
        restart();
        account.kill = { at, when };
        const outcome = await run().catch((error: unknown) => error);
        account.restart();
        expect(await run()).toMatchObject({ ok: true });
        expectFinishedCopy();
        if (outcome instanceof Killed) continue;
        expect(at).toBeGreaterThan(10);
        break;
      }
    }
  });
});

describe('an import that cannot be made', () => {
  const detail = async (ctx = context()) => {
    const result = await run(ctx);
    return result.ok ? 'made' : result.verdict.reasons[0]!.detail;
  };
  const failing = (route: string, status: number) => {
    const ctx = context();
    const app = account.as('app');
    ctx.app.forOwner = async () => ({
      accountType: 'Organization',
      request: async (asked, parameters) => {
        if (asked === route) throw new GitHubRequestError('github request failed', status);
        return app(asked, parameters);
      },
    });
    return ctx;
  };

  it.each([
    ['is private', { view: { ...view, private: true, visibility: 'private' }, head: HEAD }, 'no public repository'],
    ['is too large', { view: { ...view, size: 5_000_000 }, head: HEAD }, 'too large'],
    ['is empty', { view }, 'is empty'],
    ['does not exist', undefined, 'no public repository'],
  ])('says so and makes nothing when the original %s', async (_why, other, words) => {
    account.others.clear();
    if (other) account.others.set('someone/lantern-game', other);
    const result = await run();
    expect(result).toMatchObject({ ok: false, original: true });
    expect(result.ok ? '' : result.verdict.reasons[0]!.detail).toContain(words);
    expect(account.repositories).toEqual([]);
  });

  it('blames the original, not the studio, when its history turns out too large', async () => {
    const ctx = context();
    ctx.ownRepositories!.copyUpstream = async () => Promise.reject(new CopyTooLargeError());
    expect(await run(ctx)).toMatchObject({
      ...{ ok: false, original: true },
      verdict: { reasons: [{ detail: 'This repository is too large to import.' }] },
    });
  });

  it('says that the studio is not set up when GitHub refuses the App', async () => {
    const words = 'Whoever runs it has to set that up first';
    expect(await detail(failing('POST /orgs/{org}/repos', 403))).toContain(words);
    const missing = context();
    missing.app.forOwner = async () => Promise.reject(new AppNotInstalledError('studio'));
    expect(await detail(missing)).toContain(words);
    account.actionsPolicy = { enabled: true, status: 403 };
    expect(await detail()).toContain(words);
    expect(account.get('lantern')!.commits.has(HEAD)).toBe(false);
    account.actionsPolicy = undefined;
    const workflows = context();
    workflows.ownRepositories!.copyUpstream = async () => Promise.reject(new CopyRefusedError('no workflows'));
    expect(await detail(workflows)).toContain(words);
  });

  it('says that the agent account got no access, and gives it when asked again', async () => {
    const refused = failing('PUT /repos/{owner}/{repo}/collaborators/{username}', 403);
    expect(await detail(refused)).toContain('can’t give its agent account access');
    expect(await run()).toMatchObject({ ok: true });
    expectFinishedCopy();
  });
});
