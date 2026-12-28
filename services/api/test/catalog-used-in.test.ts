import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { run } from '../../../packages/gm-cli/src/cli.js';
import { createApp } from '../src/app/app.js';
import { catalogCache } from '../src/catalog/cache.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const WALL = 't1:kenney-mini-dungeon/wall@2.0';

async function gm(argv: string[], cwd: string, root: string): Promise<string[]> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, {
    cwd,
    env: { OGM_ASSETS_ROOT: root },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  expect({ argv, code, err }).toEqual({ argv, code: 0, err: [] });
  return out;
}

/** A library with a catalogue, and an Open-Games checkout whose Dusk Helm lists the orc and the wall. */
async function fixture(): Promise<{ root: string; repo: string; game: string }> {
  const root = mkdtempSync(join(tmpdir(), 'catalog-used-in-'));
  cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
    recursive: true,
  });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', title: 'Mini Dungeon', vendor: 'Kenney' }] }),
  );
  // `gm assets use` verifies the pinned files exist in the extracted pack.
  const models = join(root, 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format');
  mkdirSync(models, { recursive: true });
  writeFileSync(join(models, 'character-orc.glb'), 'orc-bytes');
  writeFileSync(join(models, 'wall.glb'), 'wall-bytes');
  mkdirSync(join(models, 'Textures'));
  writeFileSync(join(models, 'Textures', 'colormap.png'), 'map-bytes');
  const repo = join(root, 'open-games');
  const game = join(repo, 'games', 'dusk-helm');
  mkdirSync(join(game, 'src'), { recursive: true });
  await gm(['assets', 'use', ORC, WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], game, root);
  writeFileSync(join(game, 'src', 'arena.ts'), `import './hud';\nspawn('${ORC}');\nwall('${WALL}');\n`);
  return { root, repo, game };
}

/*
 * #1526: the catalogue's used-in list and `gm assets used-in` must say the same thing, or the allowlist badge and an
 * agent asking the CLI would disagree about whether an asset is safe to drop.
 */
it('serves the same used-in places through the API as gm assets used-in prints', async () => {
  const { root, repo } = await fixture();
  try {
    const cli = new Map(
      (await gm(['assets', 'used-in', '--write', '--json'], repo, root))
        .map((line) => JSON.parse(line) as { id: string; usedIn: unknown[] })
        .map((row) => [row.id, row.usedIn]),
    );
    expect(cli.get(ORC)).toEqual([{ game: 'dusk-helm', file: 'src/arena.ts', line: 2 }]);

    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'u_used',
        email: 'used@example.test',
        displayName: 'Used',
        platformRole: 'admin',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    await publishCatalog(root);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    for (const id of [ORC, WALL]) {
      const response = await app.request(`/api/catalog/assets/${encodeURIComponent(id)}`, {
        headers: asUser('u_used'),
      });
      expect(response.status).toBe(200);
      expect(((await response.json()) as { usedIn: unknown[] }).usedIn).toEqual(cli.get(id));
    }
    const list = await app.request('/api/catalog/assets?q=orc&kind=model', { headers: asUser('u_used') });
    const body = (await list.json()) as { assets: { id: string; usedIn: unknown[] }[] };
    expect(body.assets.find((asset) => asset.id === ORC)?.usedIn).toEqual(cli.get(ORC));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

it('picks up updated usage without rebuilding the catalogue', async () => {
  const { root, repo, game } = await fixture();
  try {
    await gm(['assets', 'used-in', '--write'], repo, root);
    await publishCatalog(root);
    const load = catalogCache(root);
    expect((await load())?.snapshot.asset(WALL)?.usedIn).toHaveLength(1);

    // A game publish updates the usage file independently of the catalogue snapshot.
    writeFileSync(join(game, 'src', 'arena.ts'), `spawn('${ORC}');\n`);
    await gm(['assets', 'used-in', '--write'], repo, root);
    expect((await load())?.snapshot.asset(WALL)?.usedIn).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

it('keeps serving the catalogue, with no usage, when the used-in index is damaged', async () => {
  const { root } = await fixture();
  try {
    mkdirSync(join(root, 'index'), { recursive: true });
    writeFileSync(join(root, 'index', 'used-in.json'), '{"version": 1, "games": {');
    await publishCatalog(root);
    const catalogue = await catalogCache(root)();
    expect(catalogue?.snapshot.asset(ORC)?.usedIn).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);
