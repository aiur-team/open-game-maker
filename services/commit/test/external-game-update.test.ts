import { afterEach, describe, expect, it, vi } from 'vitest';
import { Octokit } from 'octokit';

import { boundedGitHubFetch, createExternalUpdateChecker } from '../src/external-game-update.js';
import { GitHubRequestError } from '../src/github-request.js';
import { createCommitApp } from '../src/server.js';
import type { GitHubApp, GitHubRequest } from '../src/types.js';
import { contextWith, fakeRequest } from './helpers.js';

const imported = 'a'.repeat(40);
const remotePin = 'b'.repeat(40);
const latest = 'c'.repeat(40);
const forkHead = 'd'.repeat(40);
const tree = 'e'.repeat(40);
const blob = 'f'.repeat(40);

type Options = {
  privateSource?: boolean;
  notFound?: boolean;
  sourceOwner?: string;
  targetId?: number;
  sourceId?: number;
  mode?: string;
  recipeSize?: number;
  head?: string;
  targetHead?: string;
  targetPin?: string;
  diverged?: boolean;
  failOnce?: boolean;
};

function fixture(options: Options = {}) {
  let failOnce = options.failOnce;
  const sourceOwner = options.sourceOwner ?? 'upstream';
  const recipe = () =>
    Buffer.from(
      JSON.stringify({ upstream: { repository: `${sourceOwner}/example`, revision: options.targetPin ?? remotePin } }),
    );
  const { request, calls } = fakeRequest(({ route }) => {
    if (route === 'GET /repos/{owner}/{repo}') {
      if (failOnce) {
        failOnce = false;
        throw new GitHubRequestError('unavailable', 503);
      }
      return { id: options.targetId ?? 456 };
    }
    if (route === 'GET /repos/{owner}/{repo}/git/ref/{ref}')
      return { object: { type: 'commit', sha: options.targetHead ?? forkHead } };
    if (route === 'GET /repos/{owner}/{repo}/git/commits/{commit_sha}') return { tree: { sha: tree } };
    if (route === 'GET /repos/{owner}/{repo}/git/trees/{tree_sha}')
      return {
        truncated: false,
        tree: [
          {
            path: 'ogm.import-recipe.json',
            type: 'blob',
            mode: options.mode ?? '100644',
            sha: blob,
            size: options.recipeSize ?? recipe().length,
          },
        ],
      };
    if (route === 'GET /repos/{owner}/{repo}/git/blobs/{file_sha}')
      return { encoding: 'base64', content: recipe().toString('base64'), size: recipe().length };
    throw new Error(`unexpected GitHub request ${route}`);
  });
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const base = `https://api.github.com/repos/${sourceOwner}/example`;
    if (url === base) {
      if (options.notFound) return new Response(null, { status: 404 });
      return Response.json({ id: options.sourceId ?? 123, private: options.privateSource ?? false });
    }
    if (url === `${base}/commits?per_page=1`) return Response.json([{ sha: options.head ?? latest }]);
    if (url.startsWith(`${base}/compare/`))
      return Response.json(
        options.diverged && url.includes(`${remotePin}...${latest}`)
          ? { status: 'diverged', ahead_by: 1, behind_by: 1 }
          : { status: 'ahead', ahead_by: 1, behind_by: 0 },
      );
    throw new Error(`unexpected GitHub URL ${url}`);
  });
  vi.stubGlobal('fetch', fetcher);
  const context = contextWith(
    request,
    {},
    { owner: 'alice', name: 'game', visibility: 'private', path: '', slug: 'game' },
  );
  const forOwner = vi.fn<GitHubApp['forOwner']>(async () => ({ accountType: 'User', request }));
  const configured = { ...context, app: { ...context.app, forOwner } };
  const check = createExternalUpdateChecker(configured);
  const input = {
    gameId: 'game-1',
    upstream: `${sourceOwner}/example`,
    sourceId: 123,
    targetId: 456,
    importedRevision: imported,
  };
  return { check, input, calls, forOwner, fetcher, context: configured };
}

afterEach(() => vi.unstubAllGlobals());

describe('external game remote update checks', () => {
  it('reads the recipe from the current remote tree and compares that pin with upstream', async () => {
    const { check, input, calls, fetcher } = fixture();
    expect(await check(input)).toEqual({ status: 'available', currentRevision: remotePin, upstreamRevision: latest });
    expect(calls).toContainEqual({
      route: 'GET /repos/{owner}/{repo}/git/trees/{tree_sha}',
      parameters: expect.objectContaining({ owner: 'alice', repo: 'game', tree_sha: tree }),
    });
    expect(fetcher).toHaveBeenCalledWith(
      `https://api.github.com/repos/upstream/example/compare/${imported}...${remotePin}?per_page=1`,
      expect.anything(),
    );
  });

  it('collapses concurrent checks and rechecks visibility before using a cached result', async () => {
    const { check, input, calls, fetcher } = fixture();
    await Promise.all([check(input), check(input)]);
    expect(calls.filter(({ route }) => route === 'GET /repos/{owner}/{repo}')).toHaveLength(1);
    const trees = calls.filter(({ route }) => route.includes('/git/trees/')).length;
    const fetchCount = fetcher.mock.calls.length;
    await check(input);
    expect(calls.filter(({ route }) => route === 'GET /repos/{owner}/{repo}')).toHaveLength(2);
    expect(calls.filter(({ route }) => route.includes('/git/trees/'))).toHaveLength(trees);
    expect(fetcher).toHaveBeenCalledTimes(fetchCount + 1);
  });

  it('does not report results for a replaced fork or upstream', async () => {
    const changedFork = fixture({ targetId: 999 });
    expect(await changedFork.check(changedFork.input)).toEqual({ status: 'unknown' });
    const changedSource = fixture({ sourceId: 999 });
    expect(await changedSource.check(changedSource.input)).toEqual({ status: 'unknown' });
  });

  it('distinguishes an up-to-date pin from divergent upstream history', async () => {
    const current = fixture({ head: remotePin });
    expect(await current.check(current.input)).toEqual({ status: 'upToDate' });
    const diverged = fixture({ diverged: true });
    expect(await diverged.check(diverged.input)).toEqual({ status: 'unknown' });
  });

  it('retries after a failed request or a repaired recipe', async () => {
    const failed = fixture({ failOnce: true });
    await expect(failed.check(failed.input)).rejects.toThrow();
    await expect(failed.check(failed.input)).resolves.toMatchObject({ status: 'available' });
    const options: Options = { mode: '120000' };
    const repaired = fixture(options);
    expect(await repaired.check(repaired.input)).toEqual({ status: 'unknown' });
    options.mode = '100644';
    await expect(repaired.check(repaired.input)).resolves.toMatchObject({ status: 'available' });
  });
});

describe('external game update safety and access', () => {
  it('rejects symlinks and oversized recipes before fetching their blobs', async () => {
    for (const options of [{ mode: '120000' }, { recipeSize: 128 * 1024 + 1 }]) {
      const { check, input, calls, fetcher } = fixture(options);
      expect(await check(input)).toEqual({ status: 'unknown' });
      expect(calls.some(({ route }) => route.includes('/git/blobs/'))).toBe(false);
      expect(fetcher).not.toHaveBeenCalled();
    }
  });

  it('does not grant access to a private upstream through the fork installation', async () => {
    const { check, input, forOwner } = fixture({ privateSource: true });
    expect(await check(input)).toEqual({ status: 'unknown' });
    expect(forOwner).not.toHaveBeenCalledWith('upstream');
    const missing = fixture({ notFound: true });
    expect(await missing.check(missing.input)).toEqual({ status: 'unknown' });
    const [, init] = missing.fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  });

  it('does not return a previous result after an upstream becomes private', async () => {
    const options: Options = {};
    const { check, input } = fixture(options);
    expect(await check(input)).toMatchObject({ status: 'available' });
    options.privateSource = true;
    expect(await check(input)).toEqual({ status: 'unknown' });
  });

  it('checks the new recipe immediately when the remote main head changes', async () => {
    const options: Options = {};
    const { check, input } = fixture(options);
    expect(await check(input)).toMatchObject({ status: 'available', currentRevision: remotePin });
    options.targetHead = '1'.repeat(40);
    options.targetPin = latest;
    expect(await check(input)).toEqual({ status: 'upToDate' });
  });
});

describe('external game update limits', () => {
  it('limits the actual anonymous reads for one game even when every remote head changes', async () => {
    const options: Options = {};
    const { check, input, fetcher } = fixture(options);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      for (let index = 0; index < 4; index += 1) {
        clock.mockReturnValue(now + index * 300_001);
        options.targetHead = String(index + 1).repeat(40);
        await expect(check(input)).resolves.toMatchObject({ status: 'available' });
      }
      clock.mockReturnValue(now + 4 * 300_001);
      options.targetHead = '5'.repeat(40);
      await expect(check(input)).rejects.toThrow('rate limited');
      expect(fetcher).toHaveBeenCalledTimes(16);
      await expect(check({ ...input, gameId: 'another-game' })).resolves.toMatchObject({ status: 'available' });
    } finally {
      clock.mockRestore();
    }
  });

  it('bounds repeated checks per game without blocking a different game sharing the source', async () => {
    const { check, input } = fixture();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      for (const digit of ['1', '2', '3']) await check({ ...input, importedRevision: digit.repeat(40) });
      await expect(check({ ...input, importedRevision: '4'.repeat(40) })).rejects.toThrow('rate limited');
      await expect(check({ ...input, gameId: 'game-2' })).resolves.toMatchObject({ status: 'available' });
      clock.mockReturnValue(now + 300_001);
      await expect(check({ ...input, importedRevision: '4'.repeat(40) })).resolves.toMatchObject({
        status: 'available',
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('bounds anonymous GitHub requests even when cached results are repeatedly requested', async () => {
    const { check, input, fetcher, calls } = fixture();
    for (let index = 0; index < 4; index += 1) await check({ ...input, gameId: `game-${index}` });
    for (let index = 0; index < 32; index += 1) await check({ ...input, gameId: `game-${index % 4}` });
    const authenticatedCalls = calls.length;
    await expect(check({ ...input, gameId: 'game-extra' })).rejects.toThrow('rate limited');
    expect(fetcher).toHaveBeenCalledTimes(48);
    expect(calls).toHaveLength(authenticatedCalls);
  });

  it('limits repeated cached checks for one game before they consume the shared budget', async () => {
    const { check, input, fetcher } = fixture();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      for (let window = 0; window < 3; window += 1) {
        clock.mockReturnValue(now + window * 300_001);
        for (let index = 0; index < 3; index += 1) await check(input);
      }
      clock.mockReturnValue(now + 3 * 300_001);
      await check(input);
      await expect(check(input)).rejects.toThrow('rate limited');
      await expect(check({ ...input, gameId: 'another-game' })).resolves.toMatchObject({ status: 'available' });
      expect(fetcher.mock.calls.length).toBeLessThan(48);
    } finally {
      clock.mockRestore();
    }
  });

  it('limits concurrent checks while a repository lookup is stalled', async () => {
    const { context, input } = fixture();
    let release!: (value: Awaited<ReturnType<typeof context.repos.resolve>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof context.repos.resolve>>>((resolve) => {
      release = resolve;
    });
    const check = createExternalUpdateChecker({ ...context, repos: { resolve: () => pending } });
    const running = Array.from({ length: 4 }, (_, index) => check({ ...input, gameId: `game-${index}` }));
    await expect(check({ ...input, gameId: 'game-extra' })).rejects.toThrow('busy');
    release({ owner: 'alice', name: 'game', path: '', slug: 'game', visibility: 'private' });
    await Promise.all(running);
  });
});

describe('external game request cancellation and bounds', () => {
  it('bounds the GitHub response before a client can parse it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(512 * 1024 + 1))),
    );
    await expect(boundedGitHubFetch('https://api.github.com/repos/a/b')).rejects.toThrow('response too large');
  });

  it('returns a timeout while a repository lookup is still pending', async () => {
    const { context, input } = fixture();
    let release!: (value: Awaited<ReturnType<typeof context.repos.resolve>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof context.repos.resolve>>>((resolve) => {
      release = resolve;
    });
    const check = createExternalUpdateChecker({ ...context, repos: { resolve: () => pending } }, 20);
    await expect(check(input)).rejects.toThrow('timed out');
    release({ owner: 'alice', name: 'game', path: '', slug: 'game', visibility: 'private' });
  });

  it('frees the concurrency slots after stalled lookups honor cancellation', async () => {
    const { context, input } = fixture();
    let aborted = 0;
    const check = createExternalUpdateChecker(
      {
        ...context,
        repos: {
          resolve: async (_id, signal) =>
            new Promise((_resolve, reject) => {
              signal?.addEventListener(
                'abort',
                () => {
                  aborted += 1;
                  reject(signal.reason);
                },
                { once: true },
              );
            }),
        },
      },
      20,
    );
    const running = Array.from({ length: 4 }, (_, index) => check({ ...input, gameId: `game-${index}` }));
    await Promise.allSettled(running);
    expect(aborted).toBe(4);
    await expect(check({ ...input, gameId: 'game-extra' })).rejects.toThrow('timed out');
    expect(aborted).toBe(5);
  });

  it('applies the response bound through the Octokit request used for the fork', async () => {
    const fallback = vi.fn(async () => Response.json({ id: 456 }));
    const client = new Octokit({
      request: { fetch: fallback },
      retry: { enabled: false },
      throttle: { enabled: false },
    });
    const request = client.request.bind(client) as unknown as GitHubRequest;
    const context = contextWith(
      request,
      {},
      { owner: 'alice', name: 'game', visibility: 'private', path: '', slug: 'game' },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(512 * 1024 + 1))),
    );
    const check = createExternalUpdateChecker(context);
    await expect(
      check({
        gameId: 'game-1',
        upstream: 'upstream/example',
        sourceId: 123,
        targetId: 456,
        importedRevision: imported,
      }),
    ).rejects.toThrow('response too large');
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('external game internal service', () => {
  it('exposes the check only to an authenticated loopback service', async () => {
    const { context, input, forOwner } = fixture();
    const { repos, ...operations } = context;
    const token = 't'.repeat(32);
    const makeApp = (remote: string) =>
      createCommitApp({
        serviceToken: token,
        repos: {
          async resolve() {
            throw new Error('write resolver must not be used for reads');
          },
        },
        sourceRepos: repos,
        operations,
        audit: { async append() {} },
        remoteAddress: () => remote,
      });
    const path = '/internal/external-games/g_00000000-0000-4000-8000-000000000000/update';
    const { gameId: _gameId, ...body } = input;
    const request = (authorization?: string) => ({
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(body),
    });
    expect((await makeApp('127.0.0.1').request(path, request())).status).toBe(401);
    expect((await makeApp('192.0.2.1').request(path, request(`Bearer ${token}`))).status).toBe(403);
    expect(forOwner).not.toHaveBeenCalled();
    const oversized = { ...request(`Bearer ${token}`), body: JSON.stringify({ ...body, extra: 'x'.repeat(4096) }) };
    expect((await makeApp('127.0.0.1').request(path, oversized)).status).toBe(413);
    const response = await makeApp('127.0.0.1').request(path, request(`Bearer ${token}`));
    expect(await response.json()).toEqual({
      status: 'available',
      currentRevision: remotePin,
      upstreamRevision: latest,
    });
  });
});
