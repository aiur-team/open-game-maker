import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { BoundaryChecker } from '../../src/boundary/checker.js';
import { GitHubRequestError } from '../../src/github-request.js';
import { contextWith, fakeRequest } from '../helpers.js';

const repository = { owner: 'alice', name: 'instance', visibility: 'private' } as const;
const gamePath = 'games/castle-game';
const integrity = `sha512-${createHash('sha512').update('foo').digest('base64')}`;
const deprecated = 'Contact maintainer@example.co.uk';
const base = {
  lockfileVersion: '9.0',
  importers: { [gamePath]: { dependencies: { foo: { specifier: '1.0.0', version: '1.0.0' } } } },
  packages: { 'foo@1.0.0': {} },
  snapshots: { 'foo@1.0.0': {} },
};
const head = {
  lockfileVersion: '9.0',
  importers: { [gamePath]: { dependencies: { foo: { specifier: '2.0.0', version: '2.0.0' } } } },
  packages: { 'foo@1.0.0': {}, 'foo@2.0.0': { resolution: { integrity }, deprecated } },
  snapshots: { 'foo@1.0.0': {}, 'foo@2.0.0': {} },
};
const encoded = (text: string) => ({
  content: Buffer.from(text).toString('base64'),
  encoding: 'base64',
  size: Buffer.byteLength(text),
});

function makeChecker(missing: boolean, registryFetch: typeof fetch) {
  const manifest = JSON.stringify({ dependencies: { foo: '2.0.0' } });
  const { request, calls } = fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/check-runs') && route.startsWith('GET')) return { check_runs: [] };
    if (route.endsWith('/files'))
      return [
        { filename: `${gamePath}/package.json`, status: 'modified', sha: 'manifest' },
        { filename: 'pnpm-lock.yaml', status: 'modified', sha: 'lock' },
      ];
    if (route.endsWith('/git/blobs/{file_sha}'))
      return encoded(parameters.file_sha === 'manifest' ? manifest : stringify(head));
    if (route.endsWith('/pulls/{pull_number}')) return { base: { sha: 'base' }, head: { sha: 'head' } };
    if (route.endsWith('/contents/{path}')) {
      if (String(parameters.path).endsWith('assets.inventory.json')) throw new GitHubRequestError('missing', 404);
      if (parameters.path === `${gamePath}/assets.lock.json`) throw new GitHubRequestError('missing', 404);
      expect(parameters.ref).toBe('base');
      if (missing) throw new GitHubRequestError('missing', 404);
      return encoded(stringify(base));
    }
    if (route.startsWith('POST') && route.endsWith('/check-runs')) return {};
    throw new Error(`unexpected route ${route}`);
  });
  const context = contextWith(request);
  const checker = new BoundaryChecker({
    app: context.app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set() },
    registryFetch,
  });
  const check = () =>
    checker.check({
      repository,
      pull: { number: 1, draft: true, headSha: 'head' },
      games: [{ gameId: 'game', path: gamePath }],
    });
  const conclusions = () =>
    calls
      .filter(({ route }) => route.startsWith('POST') && route.endsWith('/check-runs'))
      .map(({ parameters }) => parameters.conclusion);
  return { check, conclusions };
}

const registry = (valid: boolean) => async () =>
  new Response(
    JSON.stringify({ name: 'foo', version: '2.0.0', deprecated, dist: { integrity: valid ? integrity : 'different' } }),
  );

it('allows a verified scoped lock and refuses missing or mismatched metadata', async () => {
  const valid = makeChecker(false, registry(true));
  await valid.check();
  expect(valid.conclusions()).toEqual(['success']);
  const missing = makeChecker(true, registry(true));
  await missing.check();
  expect(missing.conclusions()).toEqual(['failure']);
  const forged = makeChecker(false, registry(false));
  await forged.check();
  expect(forged.conclusions()).toEqual(['failure']);
});

it('retries a temporary registry outage on the same head', async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('offline')).mockImplementation(registry(true));
  const fixture = makeChecker(false, fetcher);
  await expect(fixture.check()).rejects.toThrow('npm registry unavailable');
  expect(fixture.conclusions()).toEqual([]);
  await fixture.check();
  expect(fixture.conclusions()).toEqual(['success']);
});
