import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import { afterEach, describe, expect, it } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { createApp } from '../../src/app/app.js';
import { setOriginalsSetting, type OriginalsSetting } from '../../src/asset-originals/policy.js';
import { prefix, sceneryRoutes } from '../../src/scenery/routes.js';
import { ids } from '../budget/fixture.js';
import { checkout, cleanupSceneRoots, setup } from '../scenes-fixture.js';

const LIBRARY = fileURLToPath(new URL('../../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const FILE = 'Models/GLB format/character-orc.glb';
const agent = { id: 'agt_01JF0000000000000000000000' };

afterEach(cleanupSceneRoots);

/** A game whose lock says `locked` of a library asset, while the library's collection says `status` and `rights`. */
async function read(options: {
  id?: string;
  /** The file in the pack that the lock names; the orc's own file unless a case names another. */
  path?: string;
  locked: string;
  library?: string;
  status?: string;
  setting: OriginalsSetting;
  by: 'person' | 'agent';
}) {
  const assetsRoot = testTempDir('ogm-originals-editor-');
  cpSync(LIBRARY, assetsRoot, { recursive: true });
  const card = join(assetsRoot, 'packs/kenney-mini-dungeon/collection.card.json');
  const collection = JSON.parse(readFileSync(card, 'utf8')) as {
    status: string;
    rights: { redistribution: string; basis: { redistribution: string }[] };
  };
  collection.status = options.status ?? collection.status;
  for (const rights of [collection.rights, ...collection.rights.basis])
    rights.redistribution = options.library ?? rights.redistribution;
  writeFileSync(card, JSON.stringify(collection));
  await writeIndex(assetsRoot, await buildIndex(assetsRoot));
  const path = options.path ?? FILE;
  const file = join(assetsRoot, 'packs/kenney-mini-dungeon/2.0/extracted', path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'orc');

  const { root, game } = checkout();
  const lockFile = join(game, 'assets.lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as { assets: unknown[] };
  const sha256 = createHash('sha256').update('orc').digest('hex');
  const rights = { uses: ['in-game'], audience: 'private', redistribution: options.locked, attribution: null };
  const id = options.id ?? ORC;
  lock.assets = [{ id, path, source: 'library', sha256, license: 'x', rights, added: '2026-11-01' }];
  writeFileSync(lockFile, JSON.stringify(lock));
  const deps = setup(root);
  setOriginalsSetting(deps.db, options.setting);
  deps.registry.principalResolvers.unshift(async () => ({
    kind: 'user',
    userId: ids.creator,
    displayName: 'Owner',
    platformRole: 'none',
    capability: 'creator',
    ...(options.by === 'agent' ? { agent } : {}),
  }));
  const app = createApp(deps);
  app.route(prefix, sceneryRoutes(assetsRoot));
  const response = await app.request(`/api/v1/games/${ids.game}/scenery/assets/0/${sha256}/${encodeURI(path)}`);
  return [response.status, response.ok ? await response.text() : ((await response.json()) as { error: string }).error];
}

describe('a library original in the editor', { timeout: 60_000 }, () => {
  it.each(['quarantined', 'rejected'])('is closed once its collection is %s, to a person too', async (status) => {
    for (const setting of ['licence', 'members'] as const)
      for (const by of ['person', 'agent'] as const)
        expect(await read({ locked: 'free', status, setting, by })).toEqual([403, 'asset_closed']);
  });

  it('is not free to pass on because the game’s own lock says so', async () => {
    const refused = [403, 'asset_original_restricted'];
    expect(await read({ locked: 'free', library: 'in-build', setting: 'licence', by: 'agent' })).toEqual(refused);
    expect(await read({ locked: 'in-build', library: 'free', setting: 'licence', by: 'agent' })).toEqual(refused);
  });

  it('is closed when the lock names a file that is not the asset’s own, or an asset the library does not know', async () => {
    const id = 't1:kenney-mini-dungeon/not-in-the-library@2.0';
    for (const lie of [{ path: 'Models/GLB format/another.glb' }, { id }, { id, status: 'quarantined' }])
      for (const setting of ['licence', 'members'] as const)
        for (const by of ['person', 'agent'] as const)
          expect(await read({ ...lie, locked: 'free', setting, by })).toEqual([403, 'asset_closed']);
  });

  it('is there for a person with either setting, and for an agent when the licence or the setting lets it', async () => {
    expect(await read({ locked: 'in-build', library: 'in-build', setting: 'licence', by: 'person' })).toEqual([
      200,
      'orc',
    ]);
    expect(await read({ locked: 'free', setting: 'licence', by: 'agent' })).toEqual([200, 'orc']);
    expect(await read({ locked: 'none', library: 'none', setting: 'members', by: 'agent' })).toEqual([200, 'orc']);
  });
});
