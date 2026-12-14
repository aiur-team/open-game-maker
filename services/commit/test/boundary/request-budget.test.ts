import { describe, expect, it, vi } from 'vitest';

import { BlobFactCache, buildTreeInput } from '../../src/boundary/inputs.js';
import { SeenPullHeads, runBoundaryPoll } from '../../src/boundary/poller.js';
import type { AuthenticatedGitHub, GitHubApp, GitHubIdentity } from '../../src/types.js';
import { fakeRequest } from '../helpers.js';

const repository = { owner: 'alice', name: 'instance', visibility: 'public' } as const;
const blobs: Record<string, string> = {
  'sha-main': 'export const x = 1;\n',
  'sha-model': 'glTF\0binary',
  'sha-lock': JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
};

function treeRequest() {
  return fakeRequest((call) => {
    if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree-1' } };
    if (call.route.endsWith('/git/trees/{tree_sha}')) {
      return {
        truncated: false,
        tree: [
          { path: 'games/blobs/src/main.ts', mode: '100644', type: 'blob', sha: 'sha-main' },
          { path: 'games/blobs/public/hero.glb', mode: '100644', type: 'blob', sha: 'sha-model' },
          { path: 'games/blobs/assets.lock.json', mode: '100644', type: 'blob', sha: 'sha-lock' },
        ],
      };
    }
    if (call.route.endsWith('/git/blobs/{file_sha}')) {
      const text = blobs[call.parameters.file_sha as string]!;
      return { content: Buffer.from(text).toString('base64'), encoding: 'base64', size: Buffer.byteLength(text) };
    }
    throw new Error(`unexpected ${call.route}`);
  });
}

describe('release tree check request budget', () => {
  it('makes no git/blobs requests when the same tree is checked again', async () => {
    const blobCache = new BlobFactCache();
    const { request, calls } = treeRequest();
    const check = () =>
      buildTreeInput({
        request,
        repository,
        sha: 'commit-1',
        blocklist: null,
        profileNames: [],
        gamePath: 'games/blobs',
        blobCache,
      });
    const first = await check();
    const firstBlobCalls = calls.filter(({ route }) => route.endsWith('/git/blobs/{file_sha}')).length;
    calls.length = 0;
    const second = await check();

    expect(firstBlobCalls).toBe(3);
    expect(calls.filter(({ route }) => route.endsWith('/git/blobs/{file_sha}'))).toEqual([]);
    expect(second).toEqual(first);
    expect(second.files.find(({ path }) => path.endsWith('main.ts'))?.content).toBe(blobs['sha-main']);
    expect(second.files.find(({ path }) => path.endsWith('hero.glb'))).toMatchObject({ binary: true });
    expect(second.lockfile).toEqual({ version: 1, family: 'any', pov: 'iso', assets: [] });
  });

  it('evicts the least recently used facts past its memory cap', () => {
    const cache = new BlobFactCache(2_000);
    const facts = (text: string) => ({ bytes: text.length, sha256: 'x', nul: false, text });
    cache.set('a', facts('a'.repeat(300)));
    cache.set('b', facts('b'.repeat(300)));
    expect(cache.get('a')).toBeDefined();
    cache.set('c', facts('c'.repeat(300)));
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBeDefined();
    expect(cache.get('c')).toBeDefined();
  });
});

describe('boundary poller request budget', () => {
  function appWith(request: AuthenticatedGitHub['request']): GitHubApp {
    return {
      async forOwner() {
        return { accountType: 'User', request };
      },
      async identity(): Promise<GitHubIdentity> {
        return { name: 'ogm-app[bot]', email: 'ogm-app[bot]@users.noreply.github.com' };
      },
    };
  }

  it('checks a pull head once per process and retries a head whose check failed', async () => {
    let heads = ['head-1', 'head-2'];
    const { request } = fakeRequest(() =>
      heads.map((sha, index) => ({ number: index + 1, draft: false, head: { sha } })),
    );
    const checked: string[] = [];
    const seen = new SeenPullHeads();
    const poll = () =>
      runBoundaryPoll({
        api: { activeRepositories: async () => [{ ...repository, gameId: 'g1', path: 'games/blobs' }] },
        app: appWith(request),
        check: async ({ pull }) => {
          checked.push(pull.headSha);
          if (pull.headSha === 'head-2' && checked.filter((sha) => sha === 'head-2').length === 1) {
            throw new Error('transient');
          }
        },
        log: vi.fn(),
        seen,
      });

    await poll();
    await poll();
    heads = ['head-3', 'head-2'];
    await poll();

    expect(checked.sort()).toEqual(['head-1', 'head-2', 'head-2', 'head-3']);
  });
});
