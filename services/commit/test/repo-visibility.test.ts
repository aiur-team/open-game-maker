import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { AssetsLock, LockEntry } from '@ogm/contracts';

import type { BoundaryCheckRequest } from '../src/boundary/poller.js';
import { GitHubRateLimitError, GitHubRequestError } from '../src/github-request.js';
import { RealBoundaryGate } from '../src/publish-gate/gate.js';
import { actualVisibility, verifiedBoundaryCheck, verifiedRepositoryResolver } from '../src/repo-visibility.js';
import type { GameRepository, GitHubApp } from '../src/types.js';
import { createCommitApp } from '../src/server.js';
import { contextWith, fakeRequest, type Call } from './helpers.js';

/*
 * #1856: every game is a folder in one operator-owned instance repository, so a game recorded "private" says nothing
 * about who can read the repository. Private-licensed assets may only pass when GitHub itself reports it private.
 */
const recordedPrivate: GameRepository = {
  owner: 'alice',
  name: 'instance',
  visibility: 'private',
  path: 'games/castle-game',
  slug: 'castle-game',
};

const synty: LockEntry = {
  id: 't1:synty-polygon-dungeon/barrel@1.0',
  sha256: createHash('sha256').update('x').digest('hex'),
  path: 'Models/SM_Prop_Barrel.glb',
  source: 'library',
  license: 'LicenseRef-Synty',
  rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null },
  added: '2026-11-01',
};

function appReporting(repo: (call: Call) => unknown, calls: Call[] = []): GitHubApp {
  const lock: AssetsLock = { version: 1, family: 'any', pov: 'iso', assets: [synty] };
  const lockBody = JSON.stringify(lock);
  return contextWith(
    fakeRequest((call) => {
      if (call.route === 'GET /repos/{owner}/{repo}') return repo(call);
      if (call.route.endsWith('/git/trees/{tree_sha}')) {
        return {
          truncated: false,
          tree: [{ path: 'assets.lock.json', mode: '100644', type: 'blob', sha: 'lock-sha', size: lockBody.length }],
        };
      }
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree-sha' } };
      if (call.route.endsWith('/git/blobs/{file_sha}')) {
        const body = call.parameters.file_sha === 'lock-sha' ? lockBody : 'x';
        return { content: Buffer.from(body).toString('base64'), encoding: 'base64', size: body.length };
      }
      throw new Error(`unexpected route ${call.route}`);
    }, calls).request,
  ).app;
}

async function releaseVerdict(app: GitHubApp) {
  const repos = verifiedRepositoryResolver({ resolve: async () => recordedPrivate }, app);
  const gate = new RealBoundaryGate({
    app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
  });
  return gate.evaluate({ kind: 'release', gameId: 'game-1', repository: await repos.resolve('game-1'), sha: 'sha' });
}

describe('actual instance repository visibility', () => {
  it('refuses a private-licensed asset in a game recorded private when the shared repository is public', async () => {
    const verdict = await releaseVerdict(appReporting(() => ({ private: false, visibility: 'public' })));
    expect(verdict).toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ code: 'rights', detail: expect.stringContaining('public repository') })],
    });
  });

  it('allows the same asset when GitHub reports the shared repository private', async () => {
    await expect(releaseVerdict(appReporting(() => ({ private: true, visibility: 'private' })))).resolves.toEqual({
      allowed: true,
      reasons: [],
    });
  });

  it('reads visibility on every resolve, so a repository made public later is caught', async () => {
    let isPrivate = true;
    const app = appReporting(() => ({ private: isPrivate }));
    const repos = verifiedRepositoryResolver({ resolve: async () => recordedPrivate }, app);
    await expect(repos.resolve('game-1')).resolves.toMatchObject({ visibility: 'private' });
    isPrivate = false;
    await expect(repos.resolve('game-1')).resolves.toMatchObject({ visibility: 'public' });
  });

  it.each([
    ['not found', () => Promise.reject(new GitHubRequestError('Not Found', 404))],
    ['server error', () => Promise.reject(new GitHubRequestError('boom', 502))],
    ['missing private flag', () => ({})],
    ['contradictory answer', () => ({ private: true, visibility: 'public' })],
  ])('fails closed to public when the lookup is unknown (%s)', async (_label, answer) => {
    await expect(actualVisibility(appReporting(answer), recordedPrivate)).resolves.toBe('public');
  });

  it('rethrows rate limits so the caller retries instead of refusing', async () => {
    const app = appReporting(() => Promise.reject(new GitHubRateLimitError()));
    await expect(actualVisibility(app, recordedPrivate)).rejects.toBeInstanceOf(GitHubRateLimitError);
  });

  it('never looks up or widens a game recorded public', async () => {
    const calls: Call[] = [];
    const app = appReporting(() => ({ private: true }), calls);
    const repos = verifiedRepositoryResolver(
      { resolve: async () => ({ ...recordedPrivate, visibility: 'public' }) },
      app,
    );
    await expect(repos.resolve('game-1')).resolves.toMatchObject({ visibility: 'public' });
    expect(calls).toEqual([]);
  });

  it('checks pull requests against the actual visibility', async () => {
    const check = vi.fn<(request: BoundaryCheckRequest) => Promise<void>>().mockResolvedValue();
    const app = appReporting(() => ({ private: false }));
    await verifiedBoundaryCheck(
      check,
      app,
    )({
      repository: { owner: 'alice', name: 'instance', visibility: 'private' },
      pull: { number: 7, draft: false, headSha: 'head' },
      games: [{ gameId: 'game-1', path: 'games/castle-game' }],
    });
    expect(check).toHaveBeenCalledWith(
      expect.objectContaining({ repository: expect.objectContaining({ visibility: 'public' }) }),
    );
  });
});

it.each([
  ['private', () => ({ private: true, visibility: 'private' })],
  ['public', () => ({ private: false, visibility: 'public' })],
  ['unknown', () => ({})],
  ['unknown', () => Promise.reject(new GitHubRequestError('Not Found', 404))],
  ['unknown', () => Promise.reject(new GitHubRateLimitError())],
])('tells the API on this host that a repository is %s', async (visibility, answer) => {
  const operations = contextWith(fakeRequest(() => undefined).request, { app: appReporting(answer) });
  const app = createCommitApp({
    ...{ serviceToken: 't'.repeat(32), operations, repos: operations.repos, audit: { append: async () => {} } },
    remoteAddress: () => '127.0.0.1',
  });
  const path = '/internal/repositories/alice/instance/visibility';
  expect((await app.request(path)).status).toBe(401);
  const response = await app.request(path, { headers: { authorization: `Bearer ${'t'.repeat(32)}` } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ visibility });
});
