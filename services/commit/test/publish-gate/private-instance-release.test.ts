import { createHash } from 'node:crypto';

import type { AssetsLock, LockEntry } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import { createCommitApp } from '../../src/server.js';
import type { GameRepository } from '../../src/types.js';
import { contextWith, fakeRequest } from '../helpers.js';

const assets: LockEntry[] = (['library', 'blob'] as const).map((source) => ({
  id: source === 'library' ? 't1:fixture-pack/library@1.0' : 't3:fixture-game/blob',
  path: `audio/${source}.ogg`,
  source,
  sha256: createHash('sha256').update('x').digest('hex'),
  license: 'LicenseRef-Test',
  rights: { uses: ['in-game'], audience: 'private', redistribution: 'none', attribution: null },
  added: '2026-11-01',
}));
const repository: GameRepository = {
  owner: 'alice',
  name: 'gm-game-1',
  visibility: 'public',
  path: '',
  slug: 'fixture-game',
};
const release = { kind: 'release', gameId: 'game-1', sha: 'release-sha', privateInstance: true } as const;

function encoded(value: string) {
  return { content: Buffer.from(value).toString('base64'), encoding: 'base64', size: Buffer.byteLength(value) };
}

function fixture({ entries = assets, copiedAsset = false, blocklistAvailable = true } = {}) {
  const lock: AssetsLock = { version: 1, family: 'any', pov: 'iso', assets: entries };
  const lockBody = JSON.stringify(lock);
  // The tree reader caches blob facts by content SHA.
  const lockSha = createHash('sha1').update(lockBody).digest('hex');
  const { request, calls } = fakeRequest(({ route, parameters }) => {
    if (route === 'POST /repos/{owner}/{repo}/git/tags') return { sha: 'tag-object' };
    if (route === 'POST /repos/{owner}/{repo}/git/refs') return {};
    if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree-sha' } };
    if (route.endsWith('/git/trees/{tree_sha}')) {
      return {
        truncated: false,
        tree: [
          { path: 'assets.lock.json', mode: '100644', type: 'blob', sha: lockSha, size: lockBody.length },
          ...(copiedAsset
            ? [
                { path: 'public/copied-audio.ogg', mode: '100644', type: 'blob', sha: 'copied-asset', size: 1 },
                { path: 'public\\copied-audio.ogg', mode: '100644', type: 'blob', sha: 'different-asset', size: 1 },
              ]
            : []),
        ],
      };
    }
    if (route.endsWith('/git/blobs/{file_sha}')) {
      if (parameters.file_sha === lockSha) return encoded(lockBody);
      return encoded(parameters.file_sha === 'copied-asset' ? 'x' : 'y');
    }
    throw new Error(`unexpected route ${route}`);
  });
  const { repos, ...operations } = contextWith(request, {}, repository);
  const gate = new RealBoundaryGate({
    app: operations.app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => (blocklistAvailable ? new Set<string>() : null) },
  });
  return { repos, operations: { ...operations, gate }, calls };
}

it('tags a public source tree with private off-repo assets when the authenticated API marks the instance private', async () => {
  const { repos, operations, calls } = fixture();
  const serviceToken = 't'.repeat(32);
  const app = createCommitApp({
    serviceToken,
    operations,
    repos,
    audit: { append: async () => undefined },
    remoteAddress: () => '127.0.0.1',
  });
  const body = JSON.stringify({ ...release, semver: '1.0.0', changelog: 'First release' });
  const send = (headers: Record<string, string>) => app.request('/internal/commit', { method: 'POST', headers, body });

  expect((await send({ 'content-type': 'application/json' })).status).toBe(401);
  expect(calls).toEqual([]);

  const response = await send({ 'content-type': 'application/json', authorization: `Bearer ${serviceToken}` });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, sha: 'tag-object' });
});

it('continues to scan the public source and only permits restricted assets kept outside it', async () => {
  const input = { ...release, repository };
  const { operations } = fixture();
  await expect(operations.gate.evaluate(input)).resolves.toEqual({ allowed: true, reasons: [] });
  // A version that could be released can be gone back to.
  await expect(operations.gate.evaluate({ ...input, kind: 'restore_game' })).resolves.toMatchObject({ allowed: true });
  await expect(operations.gate.evaluate({ ...input, privateInstance: undefined })).resolves.toMatchObject({
    allowed: false,
  });
  await expect(
    operations.gate.evaluate({ ...input, kind: 'set_visibility', targetVisibility: 'public' }),
  ).resolves.toMatchObject({ allowed: false });
  await expect(fixture({ blocklistAvailable: false }).operations.gate.evaluate(input)).resolves.toMatchObject({
    allowed: false,
    reasons: [{ code: 'denylist', detail: 'blocklist unavailable' }],
  });

  const publicEntries = assets.map((asset) => ({ ...asset, rights: { ...asset.rights, audience: 'public' } }) as const);
  const vendoredEntries = assets.map((asset) => ({ ...asset, source: 'vendored' }) as const);
  for (const options of [{ entries: publicEntries }, { entries: vendoredEntries }, { copiedAsset: true }]) {
    await expect(fixture(options).operations.gate.evaluate(input)).resolves.toMatchObject({
      allowed: false,
      reasons: expect.arrayContaining([
        expect.objectContaining({ code: 'rights', detail: expect.stringContaining('prohibit redistribution') }),
      ]),
    });
  }
});
