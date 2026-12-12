import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

/*
 * #2157: the catalogue's filters are multi-select ("Characters + Roads shows both"), so a repeated parameter must
 * mean "any of these", and one bad value must still be refused rather than silently widening the result.
 */
it('reads repeated kind, pack and style parameters as any-of filters', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-multi-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [{ id: 'kenney-mini-dungeon', title: 'Mini Dungeon', vendor: 'Kenney' }, { id: 'kenney-music-loops' }],
      }),
    );
    const nightPatrol = join(root, 'packs', 'kenney-music-loops', 'cards', 'night-patrol.card.json');
    const card = JSON.parse(readFileSync(nightPatrol, 'utf8')) as { status: string };
    writeFileSync(nightPatrol, JSON.stringify({ ...card, status: 'tagged' }));
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'u_multi',
        email: 'multi@example.test',
        displayName: 'Multi',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const ids = async (query: string) => {
      const response = await app.request(`/api/catalog/assets?use=all&limit=100&${query}`, {
        headers: asUser('u_multi'),
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { assets: { id: string }[]; facets: Record<string, unknown> };
      return { ids: body.assets.map((asset) => asset.id).sort(), facets: body.facets };
    };
    const models = await ids('kind=model');
    expect(models.ids.length).toBeGreaterThan(0);
    expect(models.facets).toHaveProperty('type');
    expect((await ids('pack=missing&pack=kenney-mini-dungeon&kind=model')).ids).toEqual(models.ids);
    expect((await ids('kind=model&style=missing')).ids).toEqual([]);
    const bad = await app.request('/api/catalog/assets?kind=model&kind=nope', { headers: asUser('u_multi') });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'invalid_kind' });
    // #1549: the Tabletop assets filter narrows to curated packs; the fixture pack has no use tag.
    expect(models.facets).toHaveProperty('tag');
    expect((await ids('kind=model&tag=use:tabletop')).ids).toEqual([]);
    const badTag = await app.request('/api/catalog/assets?tag=use:nope', { headers: asUser('u_multi') });
    expect(badTag.status).toBe(400);
    expect(await badTag.json()).toEqual({ error: 'invalid_tag' });
    const editor = await app.request('/api/catalog/assets?editorKind=music&limit=1', { headers: asUser('u_multi') });
    expect(editor.status).toBe(200);
    expect(await editor.json()).toMatchObject({ editorFilterApplied: true });
    const editorTiles = await app.request('/api/catalog/assets?editorKind=music&limit=1&view=tile', {
      headers: asUser('u_multi'),
    });
    expect(editorTiles.status).toBe(200);
    expect(await editorTiles.json()).toMatchObject({ editorFilterApplied: true });
    const unfiltered = await app.request('/api/catalog/assets?limit=1', { headers: asUser('u_multi') });
    const { nextCursor } = (await unfiltered.json()) as { nextCursor: string };
    expect(
      (
        await app.request(`/api/catalog/assets?editorKind=music&limit=1&cursor=${nextCursor}`, {
          headers: asUser('u_multi'),
        })
      ).status,
    ).toBe(409);
    expect((await app.request('/api/catalog/assets?editorKind=bogus', { headers: asUser('u_multi') })).status).toBe(
      400,
    );

    const tracks = '/api/catalog/assets?kind=music&pack=kenney-music-loops';
    const headers = asUser('u_multi');
    const first = await app.request(`${tracks}&audioSort=title-desc&limit=1`, { headers });
    expect(first.status).toBe(200);
    const page = (await first.json()) as { assets: { title: string }[]; nextCursor: string; generation: string };
    expect(page.assets.map(({ title }) => title)).toEqual(['Night Patrol']);
    const identity = await app.request('/api/catalog/identity', { headers });
    expect(identity.status).toBe(200);
    expect(page.generation).toEqual(expect.any(String));
    expect(await identity.json()).toMatchObject({ generation: page.generation });
    const next = await app.request(`${tracks}&audioSort=title-desc&view=tile&cursor=${page.nextCursor}`, { headers });
    expect(next.status).toBe(200);
    expect(await next.json()).toMatchObject({ assets: [{ title: 'Infinite Descent' }], nextCursor: null });
    expect((await app.request(`${tracks}&audioSort=title-asc&cursor=${page.nextCursor}`, { headers })).status).toBe(
      409,
    );
    expect((await app.request('/api/catalog/assets?kind=model&audioSort=title-asc', { headers })).status).toBe(400);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
