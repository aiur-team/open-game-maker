import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commitService } from '../src/app/commit-service.js';
import { supportsPrivateTiles } from '../src/catalog/private-tile-capability.js';
import { remoteUpdate } from '../src/external-games/commit-client.js';
import { CommitUnavailable, HttpCommitClient } from '../src/releases/commit-client.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp, makeDeps, type TestUser } from './helpers.js';

const maker: TestUser = {
  kind: 'user',
  userId: 'u-maker',
  displayName: 'Maker',
  email: 'maker@example.com',
  platformRole: 'none',
  capability: 'creator',
};

// The prod role leaves both settings unset (#3336); each reader then says so instead of failing on `undefined`.
function depsWithoutCommitService() {
  const deps = makeDeps();
  installUsers(deps, [maker]);
  Object.assign(deps.config, { commitInternalUrl: undefined, commitServiceToken: undefined });
  return deps;
}

const post = (headers: Record<string, string>, body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

describe('without a commit service', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('is configured only by an address and a token together', () => {
    const config = makeDeps().config;
    expect(commitService({ config: { ...config, commitInternalUrl: 'http://127.0.0.1:4301/' } })).toEqual({
      baseUrl: 'http://127.0.0.1:4301',
      token: config.commitServiceToken,
    });
    expect(commitService({ config: { ...config, commitInternalUrl: undefined } })).toBeNull();
    expect(commitService({ config: { ...config, commitServiceToken: undefined } })).toBeNull();
  });

  it.each([
    [
      'a new game',
      '/api/v1/games',
      post(asUser(maker.userId), { title: 'Game', repoVisibility: 'private' }),
      503,
      'repo_provisioner_unavailable',
    ],
    [
      'a GitHub connection',
      '/api/v1/github/connect',
      post(asUser(maker.userId), { installationId: '42', code: 'code' }),
      503,
      'github_lookup_unavailable',
    ],
    [
      'a QA create fence',
      '/internal/qa/create-fence/g_qa-fence-probe-test',
      post({ 'x-ogm-internal': INTERNAL_TOKEN }, { owner: 'run-1' }),
      409,
      'qa_commit_service_unavailable',
    ],
    [
      'the failed-create audit',
      '/api/v1/internal/admin/games/prune-failed-candidates',
      { headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'x-ogm-service': 'commit' } },
      503,
      'create_audit_unavailable',
    ],
  ])('refuses %s', async (_name, path, init, status, error) => {
    const { app } = await makeApp(depsWithoutCommitService());
    const response = await app.request(path, init);
    expect([response.status, await response.json()]).toEqual([status, expect.objectContaining({ error })]);
  });

  it('reports commit operations, remote checks and private tiles as unavailable', async () => {
    const release = { kind: 'release', gameId: 'g_1', sha: 'a'.repeat(40), semver: '1.0.0', changelog: 'x' } as const;
    await expect(new HttpCommitClient(undefined, undefined).execute(release)).rejects.toBeInstanceOf(CommitUnavailable);
    const source = { upstream: 'upstream/example', sourceId: 1, targetId: 2, importedRevision: 'b'.repeat(40) };
    await expect(remoteUpdate(depsWithoutCommitService(), 'g_1', source)).rejects.toThrow('remote update unavailable');
    expect(await supportsPrivateTiles(undefined, undefined)).toBe(false);
  });
});
