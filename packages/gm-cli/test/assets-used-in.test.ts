import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import { ORC, SHEET, WALL, preparedLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

function writeSource(cwd: string, file: string, text: string): void {
  mkdirSync(join(cwd, file, '..'), { recursive: true });
  writeFileSync(join(cwd, file), text);
}

/** An Open-Games checkout: two games under games/, each with its own asset list and code. */
async function checkout(root: string): Promise<string> {
  const repo = tempDir('gm-used-in-');
  const dusk = join(repo, 'games', 'dusk-helm');
  const blobs = join(repo, 'games', 'blobs');
  mkdirSync(dusk, { recursive: true });
  mkdirSync(blobs, { recursive: true });
  const env = { OGM_ASSETS_ROOT: root };
  const family = ['--family', 'chunky-low-poly', '--pov', 'iso'];
  expect((await gm(['assets', 'use', ORC, WALL, SHEET, ...family], { cwd: dusk, env })).code).toBe(0);
  expect((await gm(['assets', 'use', ORC, WALL, ...family], { cwd: blobs, env })).code).toBe(0);
  // Dusk Helm names the orc twice, builds the sheet's id at runtime, and loads the wall by its repo path.
  writeSource(
    dusk,
    'src/scenes/arena.ts',
    [`/* the arena's hero`, `   was the knight */`, `spawn('${ORC}');`, `boss('${ORC}');`, ''].join('\n'),
  );
  writeSource(
    dusk,
    'src/sprites.ts',
    'export const sheet = (name: string) => `t1:kenney-mini-dungeon/${name}-sheet@2.0`;\n',
  );
  writeSource(dusk, 'index.html', `<html>\n<link rel="preload" href="Models/GLB format/wall.glb">\n</html>\n`);
  // Blobs uses the orc; the wall is listed but nothing names it any more, except a comment and a test.
  writeSource(blobs, 'src/main.ts', `// was '${WALL}'\nload('${ORC}');\n`);
  writeSource(blobs, 'src/main.test.ts', `expect('${WALL}');\n`);
  return repo;
}

function lockOf(dir: string): AssetsLock {
  return JSON.parse(readFileSync(join(dir, 'assets.lock.json'), 'utf8')) as AssetsLock;
}

/*
 * #1526: the catalogue shows where each asset is used. The answer must come from the same scan `gm assets unused`
 * reads, so an asset the list holds and the code names has a place to point at, and one the code dropped has none.
 */
describe('gm assets used-in', () => {
  it('gives every asset a game names a game, file and line, and none to the assets gm assets unused reports', async () => {
    const root = preparedLibrary();
    const repo = await checkout(root);

    const all = await gm(['assets', 'used-in', '--json'], { cwd: repo });
    expect(all.code).toBe(0);
    const byId = new Map(
      all.out.map((line) => JSON.parse(line) as { id: string; usedIn: unknown[] }).map((row) => [row.id, row.usedIn]),
    );
    expect(byId.get(ORC)).toEqual([
      { game: 'blobs', file: 'src/main.ts', line: 2 },
      { game: 'dusk-helm', file: 'src/scenes/arena.ts', line: 3 },
      { game: 'dusk-helm', file: 'src/scenes/arena.ts', line: 4 },
    ]);
    expect(byId.get(SHEET)).toEqual([{ game: 'dusk-helm', file: 'src/sprites.ts', line: 1 }]);
    expect(byId.get(WALL)).toEqual([{ game: 'dusk-helm', file: 'index.html', line: 2 }]);

    for (const game of ['dusk-helm', 'blobs']) {
      const dir = join(repo, 'games', game);
      const unused = (await gm(['assets', 'unused', '--json'], { cwd: dir })).out.map(
        (line) => (JSON.parse(line) as { id: string }).id,
      );
      for (const entry of lockOf(dir).assets) {
        const places = (byId.get(entry.id) ?? []).filter((site) => (site as { game: string }).game === game);
        expect({ game, id: entry.id, used: places.length > 0 }).toEqual({
          game,
          id: entry.id,
          used: !unused.includes(entry.id),
        });
      }
    }
    // Dusk Helm uses everything it lists; Blobs dropped the wall.
    expect((await gm(['assets', 'unused'], { cwd: join(repo, 'games', 'dusk-helm') })).out).toEqual([]);
    expect((await gm(['assets', 'unused', '--json'], { cwd: join(repo, 'games', 'blobs') })).out).toHaveLength(1);
  });

  it('answers for one id in text, and from inside a game reads only that game', async () => {
    const root = preparedLibrary();
    const repo = await checkout(root);
    expect((await gm(['assets', 'used-in', ORC], { cwd: join(repo, 'games', 'dusk-helm') })).out).toEqual([
      `${ORC}  dusk-helm  src/scenes/arena.ts:3`,
      `${ORC}  dusk-helm  src/scenes/arena.ts:4`,
    ]);
    expect((await gm(['assets', 'used-in', WALL], { cwd: join(repo, 'games', 'blobs') })).out).toEqual([]);
  });

  it("saves the scan as the library's index with --write, replacing only the games it scanned", async () => {
    const root = preparedLibrary();
    const repo = await checkout(root);
    const env = { OGM_ASSETS_ROOT: root };
    expect((await gm(['assets', 'used-in', '--write'], { cwd: repo, env })).code).toBe(0);
    const saved = () =>
      JSON.parse(readFileSync(join(root, 'index', 'used-in.json'), 'utf8')) as {
        games: Record<string, { assets: Record<string, unknown[]> }>;
      };
    expect(Object.keys(saved().games).sort()).toEqual(['blobs', 'dusk-helm']);

    // Blobs stops using the orc: rescanning Blobs alone drops its entry and keeps Dusk Helm's.
    writeSource(join(repo, 'games', 'blobs'), 'src/main.ts', `load('${WALL}');\n`);
    const rescan = await gm(['assets', 'used-in', '--write'], { cwd: join(repo, 'games', 'blobs'), env });
    expect(rescan.code).toBe(0);
    // Saving does not widen the answer: run inside Blobs, it still reports only Blobs.
    expect(rescan.out).toEqual([`${WALL}  blobs  src/main.ts:1`]);
    expect(saved().games.blobs!.assets).toEqual({ [WALL]: [{ file: 'src/main.ts', line: 1 }] });
    expect(saved().games['dusk-helm']!.assets[ORC]).toHaveLength(2);
  });
});
