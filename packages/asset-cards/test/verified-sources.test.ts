import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { isVerifiedAssetSources, verifiedAssetSources } from '../src/verified-sources.js';

const fixture = fileURLToPath(new URL('./fixtures/library/', import.meta.url));
const id = 't1:synty-polygon-goblin-war-camp/buildings/sm-bld-prop-torch-01@v3';

it('rejects ambiguous collection identities and protects the verified result from mutation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-verified-sources-'));
  cpSync(fixture, root, { recursive: true });
  const verified = await verifiedAssetSources(root, [id]);
  expect(verified.get(id)?.rights.redistribution).toBe('in-build');
  expect(isVerifiedAssetSources(verified)).toBe(true);
  expect(isVerifiedAssetSources(new Map(verified))).toBe(false);
  expect(() => (verified as Map<string, unknown>).set(id, {})).toThrow();

  const duplicate = join(root, 'sets/synty-polygon-goblin-war-camp/collection.card.json');
  mkdirSync(dirname(duplicate), { recursive: true });
  cpSync(join(root, 'packs/synty-polygon-goblin-war-camp/collection.card.json'), duplicate);
  expect((await verifiedAssetSources(root, [id])).has(id)).toBe(false);
});
