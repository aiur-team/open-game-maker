import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { run } from '../../../packages/gm-cli/src/cli.js';
import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

async function cli(args: string[], cwd: string, root: string): Promise<{ code: number; ids: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run([...args, '--json'], {
    cwd,
    env: { OGM_ASSETS_ROOT: root },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, ids: out.map((line) => (JSON.parse(line) as { id: string }).id), err };
}

it('searches the shared index inside a game repo, with the lock as a filter on the same results', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-lock-'));
  const game = mkdtempSync(join(tmpdir(), 'catalog-lock-game-'));
  const other = mkdtempSync(join(tmpdir(), 'catalog-lock-other-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const lock = (family: string) => JSON.stringify({ version: 1, family, pov: 'topdown', assets: [] });
    writeFileSync(join(game, 'assets.lock.json'), lock('chunky-low-poly'));
    writeFileSync(join(other, 'assets.lock.json'), lock('pixel-art'));
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'u_lock',
        email: 'lock@example.test',
        displayName: 'Lock',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    await publishCatalog(root);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const response = await app.request('/api/catalog/assets?q=orc&pack=kenney-mini-dungeon&limit=10', {
      headers: asUser('u_lock'),
    });
    const api = ((await response.json()) as { assets: { id: string }[] }).assets.map((asset) => asset.id);
    expect(api).toContain('t1:kenney-mini-dungeon/character-orc@2.0');
    // Catalogue filters work inside a game, and the order is the API's.
    expect(await cli(['assets', 'search', 'orc', '--pack', 'kenney-mini-dungeon'], game, root)).toEqual({
      code: 0,
      ids: api,
      err: [],
    });
    // Another family's lock filters the same results; --use all cannot lift it.
    expect((await cli(['assets', 'search', 'orc'], other, root)).ids).toEqual([]);
    expect((await cli(['assets', 'search', 'orc', '--use', 'all'], other, root)).ids).toEqual([]);

    expect((await app.request('/api/catalog/assets?use=in-gam', { headers: asUser('u_lock') })).status).toBe(400);
    expect((await app.request(`/api/catalog/assets?q=${'a'.repeat(201)}`, { headers: asUser('u_lock') })).status).toBe(
      400,
    );
    const first = (await (await app.request('/api/catalog/assets?limit=1', { headers: asUser('u_lock') })).json()) as {
      nextCursor: string;
    };
    const moved = await app.request(`/api/catalog/assets?limit=1&q=orc&cursor=${first.nextCursor}`, {
      headers: asUser('u_lock'),
    });
    expect(moved.status).toBe(409);
    expect(await moved.json()).toEqual({ error: 'cursor_expired', restart: true });
  } finally {
    for (const path of [root, game, other]) rmSync(path, { recursive: true, force: true });
  }
}, 180_000);
