import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

it('returns the curated look for historical pack tags in search, details and browser results', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-look-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    const pack = 'kenney-mini-dungeon';
    const path = join(root, 'packs', pack, 'collection.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...card, describe: { ...card.describe, style_family: 'simple-low-poly' } }));
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: pack, vendor: 'Kenney', title: 'Mini Dungeon' }] }),
    );
    await publishCatalog(root);
    const deps = makeDeps();
    const userId = 'u_catalog_look';
    installUsers(deps, [
      {
        kind: 'user',
        userId,
        email: 'catalog-look@example.test',
        displayName: 'Look',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const headers = asUser(userId);
    const id = 't1:kenney-mini-dungeon/character-orc@2.0';
    const expected = { id, style: 'chunky-low-poly' };
    const search = await app.request(`${prefix}/assets?pack=${pack}&style=chunky-low-poly&kind=model`, { headers });
    expect(search.status).toBe(200);
    expect(await search.json()).toMatchObject({ assets: expect.arrayContaining([expect.objectContaining(expected)]) });
    const details = await app.request(`${prefix}/assets/${encodeURIComponent(id)}`, { headers });
    expect(details.status).toBe(200);
    expect(await details.json()).toMatchObject(expected);
    const browser = await app.request(`${prefix}/browser`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        path: ['visual', 'lowpoly'],
        packs: [pack],
        q: 'orc',
        results: true,
        includeWaveforms: false,
      }),
    });
    expect(browser.status).toBe(200);
    expect(await browser.json()).toMatchObject({ assets: expect.arrayContaining([expect.objectContaining(expected)]) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
