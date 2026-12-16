import { expect, it } from 'vitest';

import { serializeLibraryInventory } from '../../../../packages/asset-cards/src/inventory-snapshot-compact.js';
import { buildDiffInput, buildTreeInput } from '../../src/boundary/inputs.js';
import { fakeRequest } from '../helpers.js';

it('reads a large committed inventory from the GitHub blob when the contents response omits text', async () => {
  const records = Array.from({ length: 50_000 }, (_, index) => {
    const hash = index.toString(16).padStart(64, '0');
    return { kind: 'asset' as const, path: hash, sha256: hash };
  });
  const inventory = serializeLibraryInventory(records, [], []);
  expect(Buffer.byteLength(inventory)).toBeGreaterThan(2 * 1024 * 1024);
  const lock = JSON.stringify({
    version: 1,
    family: 'any',
    pov: 'side',
    assets: [
      {
        id: 't3:x/art/file',
        path: 'art/file.txt',
        sha256: '0'.repeat(64),
        source: 'vendored',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        added: '2026-12-16',
      },
    ],
  });
  const encoded = (text: string) => ({
    content: Buffer.from(text).toString('base64'),
    encoding: 'base64',
    size: Buffer.byteLength(text),
  });
  const { request, calls } = fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/contents/{path}')) {
      if (String(parameters.path).endsWith('assets.inventory.json'))
        return { encoding: 'none', content: '', sha: 'inventory' };
      return encoded(lock);
    }
    if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
    if (route.endsWith('/git/trees/{tree_sha}'))
      return {
        truncated: false,
        tree: [
          { type: 'blob', path: 'games/x/assets.lock.json', mode: '100644', sha: 'lock' },
          { type: 'blob', path: 'games/x/assets.inventory.json', mode: '100644', sha: 'inventory' },
        ],
      };
    if (route.endsWith('/git/blobs/{file_sha}')) return encoded(parameters.file_sha === 'inventory' ? inventory : lock);
    throw new Error(`unexpected route ${route}`);
  });
  const repository = { owner: 'fixture', name: 'game', visibility: 'private' as const };
  const common = { request, repository, blocklist: new Set<string>(), profileNames: [], gamePath: 'games/x' };
  const diff = await buildDiffInput({
    ...common,
    prNumber: 7,
    pull: { number: 7, headSha: 'pinned-head', draft: false },
    changed: [],
  });
  expect(diff.input.inventoryText).toBe(inventory);
  expect(
    calls.some(({ route, parameters }) => route.endsWith('/contents/{path}') && parameters.ref === 'pinned-head'),
  ).toBe(true);
  const tree = await buildTreeInput({ ...common, sha: 'pinned-head' });
  expect(tree.inventoryText).toBe(inventory);
});
