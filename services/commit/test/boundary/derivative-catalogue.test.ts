import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { createLibraryInventory } from '@ogm/asset-cards';
import { fixtureAssetInventory } from '../../../../scripts/test/fixture-asset-inventory.js';
import { evaluateBoundary } from '../../src/boundary/evaluate.js';
import { buildInlineTreeInput } from '../../src/boundary/inputs.js';
import { withVerifiedSources } from '../../src/boundary/verified-sources.js';

const fixture = fileURLToPath(new URL('../../../../packages/asset-cards/test/fixtures/library/', import.meta.url));
const contents = 'independently generated derivative';
const sha256 = createHash('sha256').update(contents).digest('hex');

function input(source: string, license: string) {
  const asset = {
    id: 't3:game/art/derivative',
    path: 'art/derivative.txt',
    sha256,
    source: 'vendored',
    license,
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    derived_from: [source],
    added: '2026-12-15',
  };
  return buildInlineTreeInput({
    files: [
      { path: asset.path, content: contents },
      {
        path: 'assets.lock.json',
        content: JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [asset] }),
      },
    ],
    visibility: 'private',
    blocklist: new Set(),
    profileNames: [],
  });
}

it('verifies off-lock sources from current catalogue cards and refuses unknown or restricted sources', async () => {
  const library = mkdtempSync(join(tmpdir(), 'boundary-library-'));
  cpSync(fixture, library, { recursive: true });
  fixtureAssetInventory(library);
  const free = input('t1:kenney-mini-dungeon/character-orc@2.0', 'CC0-1.0');
  free.inventoryText = await createLibraryInventory(library, ['t1:kenney-mini-dungeon/character-orc@2.0']);
  expect(evaluateBoundary(free).allowed).toBe(false);
  expect(evaluateBoundary(await withVerifiedSources(free, library)).allowed).toBe(true);
  expect(evaluateBoundary(await withVerifiedSources(free)).allowed).toBe(true);

  const restricted = input(
    't1:synty-polygon-goblin-war-camp/buildings/sm-bld-prop-torch-01@v3',
    'LicenseRef-synty-personal',
  );
  restricted.inventoryText = await createLibraryInventory(library, [
    't1:synty-polygon-goblin-war-camp/buildings/sm-bld-prop-torch-01@v3',
  ]);
  const verdict = evaluateBoundary(await withVerifiedSources(restricted, library));
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons.some(({ detail }) => detail.includes('exceeds source rights'))).toBe(true);

  const unknown = input('t1:kenney-mini-dungeon/missing@2.0', 'CC0-1.0');
  unknown.inventoryText = await createLibraryInventory(library, ['t1:kenney-mini-dungeon/missing@2.0']);
  expect(evaluateBoundary(await withVerifiedSources(unknown, library)).allowed).toBe(false);
});

it('requires host inventory for a vendored file and refuses unindexed library bytes', async () => {
  const asset = {
    id: 't3:game/art/file',
    path: 'art/file.txt',
    sha256,
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-12-15',
  };
  const game = buildInlineTreeInput({
    files: [
      { path: asset.path, content: contents },
      {
        path: 'assets.lock.json',
        content: JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [asset] }),
      },
    ],
    visibility: 'private',
    blocklist: new Set(),
    profileNames: [],
  });
  expect(evaluateBoundary(await withVerifiedSources(game)).allowed).toBe(false);
  const root = mkdtempSync(join(tmpdir(), 'boundary-inventory-'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  game.inventoryText = await createLibraryInventory(root, []);
  expect(evaluateBoundary(await withVerifiedSources(game, root)).allowed).toBe(true);
  expect(evaluateBoundary(await withVerifiedSources(game)).allowed).toBe(true);

  const payload = join(root, 'packs/uncarded/1/extracted');
  mkdirSync(payload, { recursive: true });
  writeFileSync(join(payload, 'pack.json'), contents);
  const copied = evaluateBoundary(await withVerifiedSources(game, root));
  expect(copied.allowed).toBe(false);
  expect(copied.reasons.some(({ detail }) => detail.includes('library asset bytes must be referenced'))).toBe(true);
});
