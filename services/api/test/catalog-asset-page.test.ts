import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

const fixture = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
let root: string;
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('names the small picture of an asset, and the size of its original before anything loads it', async () => {
  root = mkdtempSync(join(tmpdir(), 'catalog-asset-page-'));
  cpSync(fixture, root, { recursive: true });
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const original = join(root, 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/character-orc.glb');
  mkdirSync(dirname(original), { recursive: true });
  writeFileSync(original, 'model');
  await publishCatalog(root);
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'maker',
      email: 'maker@example.test',
      displayName: 'Maker',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const headers = asUser('maker');
  const id = encodeURIComponent('t1:kenney-mini-dungeon/character-orc@2.0');
  const page = (await (await app.request(`${prefix}/assets/${id}`, { headers })).json()) as Record<string, unknown>;
  expect(page.tile).toContain('/media/tile');
  expect(page.original).toEqual({ format: 'glb', bytes: 5 });
}, 30_000);
