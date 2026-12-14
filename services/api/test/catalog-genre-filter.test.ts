import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

/*
 * #1693: the New Game Sound step lists owned songs by artist and genre. A genre is the card's `describe.genre`, so the
 * catalogue must count it as a facet and narrow by it (any of the repeated values), and refuse a malformed one.
 */
it('counts and filters music by genre', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-genre-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'kenney-music-loops', title: 'Music Loops', vendor: 'Kenney' }] }),
    );
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'u_genre',
        email: 'genre@example.test',
        displayName: 'Genre',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    await publishCatalog(root);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const page = async (query: string) => {
      const response = await app.request(`/api/catalog/assets?use=all&limit=100&kind=music&${query}`, {
        headers: asUser('u_genre'),
      });
      expect(response.status).toBe(200);
      return (await response.json()) as {
        assets: { id: string; genres?: string[] }[];
        facets: Record<string, Record<string, number>>;
      };
    };
    const all = await page('');
    expect(all.facets.genre?.chiptune).toBeGreaterThan(0);
    const chiptune = await page('genre=chiptune');
    expect(chiptune.assets.length).toBe(all.facets.genre!.chiptune);
    expect(chiptune.assets.every((asset) => asset.genres?.includes('chiptune'))).toBe(true);
    expect((await page('genre=nope-not-a-genre')).assets).toEqual([]);
    expect((await page('genre=nope-not-a-genre&genre=chiptune')).assets.length).toBe(chiptune.assets.length);
    const bad = await app.request('/api/catalog/assets?genre=Bad%20Genre', { headers: asUser('u_genre') });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'invalid_genre' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
