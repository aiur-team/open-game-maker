import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { createLibraryInventory } from '@ogm/asset-cards';
import { KIT_ASSET, addKitPack } from '../../../../scripts/test/kit-pack.js';
import { evaluateBoundary } from '../../src/boundary/evaluate.js';
import { buildDiffInput } from '../../src/boundary/inputs.js';
import { withVerifiedSources } from '../../src/boundary/verified-sources.js';
import { fakeRequest } from '../helpers.js';
import type { BoundaryInput } from '../../src/boundary/types.js';

it('checks the selected head lock and 300 KiB asset against the host inventory in diff mode', async () => {
  const bytes = Buffer.alloc(300 * 1024, 17);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const asset = {
    id: 't3:x/art/sheet.png',
    path: 'art/sheet.png',
    sha256,
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-12-15',
  };
  const lock = (assets: unknown[]) => JSON.stringify({ version: 1, family: 'any', pov: 'side', assets });
  const root = mkdtempSync(join(tmpdir(), 'boundary-diff-inventory-'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  const inventory = await createLibraryInventory(root, []);
  const encoded = (data: Buffer | string) => {
    const buffer = Buffer.from(data);
    return { content: buffer.toString('base64'), encoding: 'base64', size: buffer.length };
  };
  const { request } = fakeRequest((call) => {
    if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
    if (call.route.endsWith('/git/trees/{tree_sha}')) {
      return {
        truncated: false,
        tree: [{ path: 'games/x/art/sheet.png', type: 'blob', mode: '100644', size: bytes.length, sha: 'asset' }],
      };
    }
    if (call.route.endsWith('/git/blobs/{file_sha}')) {
      return encoded(call.parameters.file_sha === 'asset' ? bytes : lock([asset]));
    }
    if (call.route.endsWith('/pulls/{pull_number}'))
      return { head: { sha: 'head' }, base: { sha: 'base' }, draft: false };
    if (call.route.includes('/compare/')) return { merge_base_commit: { sha: 'base' } };
    if (call.route.endsWith('/contents/{path}') && String(call.parameters.path).endsWith('assets.inventory.json'))
      return encoded(inventory);
    if (call.route.endsWith('/contents/{path}'))
      return encoded(call.parameters.ref === 'head' ? lock([asset]) : lock([]));
    throw new Error(`unexpected route ${call.route}`);
  });
  const options = {
    request,
    repository: { owner: 'fixture', name: 'game', visibility: 'private' as const },
    prNumber: 7,
    pull: { number: 7, headSha: 'head', draft: false },
    blocklist: new Set<string>(),
    profileNames: [],
    gamePath: 'games/x',
  };
  const lockChange = { filename: 'games/x/assets.lock.json', status: 'modified', sha: 'lock' };
  const assetChange = { filename: 'games/x/art/sheet.png', status: 'added', sha: 'asset' };
  const added = await buildDiffInput({ ...options, changed: [lockChange, assetChange] });
  expect(evaluateBoundary(await withVerifiedSources(added.input, root)).allowed).toBe(true);
  expect(evaluateBoundary(await withVerifiedSources(added.input)).allowed).toBe(true);

  const unchanged = await buildDiffInput({ ...options, changed: [lockChange] });
  expect(evaluateBoundary(await withVerifiedSources(unchanged.input, root)).allowed).toBe(true);

  const extracted = join(root, 'packs/uncarded/1/extracted');
  mkdirSync(extracted, { recursive: true });
  writeFileSync(join(extracted, 'sheet.png'), bytes);
  const verdict = evaluateBoundary(await withVerifiedSources(added.input, root));
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons.some(({ detail }) => detail.includes('library asset bytes must be referenced'))).toBe(true);
});

it('accepts valid pinned files at both size limits and refuses an oversized snapshot', async () => {
  const mib = 1024 * 1024;
  const assets = [25, 25, 14].map((size, index) => {
    const bytes = Buffer.alloc(size * mib, index + 1);
    return {
      id: `t3:x/art/${index}`,
      path: `art/${index}.bin`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      source: 'vendored' as const,
      license: 'CC0-1.0',
      rights: {
        uses: ['in-game' as const],
        audience: 'public' as const,
        redistribution: 'free' as const,
        attribution: null,
      },
      added: '2026-12-15',
    };
  });
  const input: BoundaryInput = {
    actor: 'agent',
    mode: 'tree',
    blocklist: new Set(),
    draft: false,
    files: assets.map((asset, index) => ({
      path: asset.path,
      status: 'added',
      bytes: [25, 25, 14][index]! * mib,
      sha256: asset.sha256,
      binary: true,
    })),
    lockfile: { version: 1, family: 'any', pov: 'side', assets },
    profileNames: [],
    visibility: 'private',
  };
  const root = mkdtempSync(join(tmpdir(), 'boundary-limit-inventory-'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  input.inventoryText = await createLibraryInventory(root, []);
  expect(evaluateBoundary(await withVerifiedSources(input, root)).allowed).toBe(true);
  input.files[2]!.bytes++;
  expect(evaluateBoundary(await withVerifiedSources(input, root)).reasons).toContainEqual(
    expect.objectContaining({ code: 'size', detail: expect.stringContaining('64 MiB') }),
  );
});

it('allows removing the final vendored entry and its inventory together', async () => {
  const input: BoundaryInput = {
    actor: 'agent',
    mode: 'diff',
    blocklist: new Set(),
    draft: false,
    files: [{ path: 'assets.inventory.json', status: 'removed', bytes: 0, sha256: '', binary: false }],
    lockfile: { version: 1, family: 'any', pov: 'side', assets: [] },
    inventoryText: null,
    profileNames: [],
    visibility: 'private',
  };
  expect(evaluateBoundary(await withVerifiedSources(input)).allowed).toBe(true);
});

it('checks an unchanged inventory against the host even when the lock has no vendored assets', async () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-empty-lock-inventory-'));
  const used = addKitPack(root);
  const inventory = await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] });
  const lock = JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [] });
  const { request } = fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/contents/{path}')) {
      const text = String(parameters.path).endsWith('assets.inventory.json') ? inventory : lock;
      return { content: Buffer.from(text).toString('base64'), encoding: 'base64' };
    }
    throw new Error(`unexpected route ${route}`);
  });
  const { input } = await buildDiffInput({
    request,
    repository: { owner: 'fixture', name: 'game', visibility: 'private' },
    prNumber: 7,
    pull: { number: 7, headSha: 'head', draft: false },
    blocklist: new Set(),
    profileNames: [],
    changed: [],
  });
  writeFileSync(used, 'changed!');
  const verdict = evaluateBoundary(await withVerifiedSources(input, root));
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons.some(({ detail }) => detail.includes('inventory mismatch'))).toBe(true);
});

it('refuses an inventory made before the game used a pack, naming the pack', async () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-uncovered-pack-'));
  addKitPack(root);
  const rights = { uses: ['in-game' as const], audience: 'public' as const, attribution: null };
  const entry = {
    id: KIT_ASSET,
    path: 'item.txt',
    sha256: createHash('sha256').update('kit item').digest('hex'),
    source: 'library' as const,
    license: 'CC0-1.0',
    rights: { ...rights, redistribution: 'free' as const },
    added: '2026-12-29',
  };
  const input: BoundaryInput = {
    actor: 'agent',
    mode: 'diff',
    blocklist: new Set(),
    draft: false,
    files: [],
    lockfile: { version: 1, family: 'any', pov: 'side', assets: [entry] },
    inventoryText: await createLibraryInventory(root, []),
    profileNames: [],
    visibility: 'private',
  };
  const detail = 'asset inventory does not cover kit; run gm assets inventory';
  for (const library of [root, null])
    expect(evaluateBoundary(await withVerifiedSources(input, library)).reasons).toContainEqual(
      expect.objectContaining({ detail }),
    );
  input.inventoryText = await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] });
  for (const library of [root, null])
    expect((await withVerifiedSources(input, library)).inventoryFailure).toBeUndefined();
});
