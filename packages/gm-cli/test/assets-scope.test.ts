import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ORC, SYNTY } from './assets-fixture.js';
import { gm, library, tempDir } from './helpers.js';

function workspace() {
  const root = tempDir();
  execFileSync('git', ['init', '-q', root]);
  const game = join(root, 'games', 'sample-game');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  const assets = library();
  writeFileSync(
    join(assets, 'catalog.json'),
    JSON.stringify({
      packs: [
        { id: 'kenney-mini-dungeon', vendor: 'Kenney', styles: ['kenney-lowpoly-3d'] },
        { id: 'kenney-tiny-dungeon', vendor: 'Kenney' },
        { id: 'synty-polygon-goblin-war-camp', vendor: 'Synty' },
      ],
    }),
  );
  return {
    root,
    game,
    env: { OGM_ASSETS_ROOT: assets },
    file: join(root, 'games', 'sample-game', 'assets.scope.json'),
  };
}

describe('gm assets scope (#2382)', () => {
  it('records a game scope and bounds search to it unless an exception is logged', async () => {
    const { root, game, env, file } = workspace();
    const ids = async (args: string[], cwd = game) =>
      (await gm(['assets', 'search', ...args, '--limit', '50'], { cwd, env })).out.map((line) => line.split(/\s+/)[0]);

    expect(await ids(['torch'])).toContain(SYNTY);
    expect((await gm(['assets', 'scope', 'include', 'artist', 'kenney'], { cwd: game, env })).code).toBe(0);
    expect((await gm(['assets', 'scope', 'include', 'style', 'kenney-lowpoly-3d'], { cwd: game, env })).code).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).include).toEqual({
      artists: ['kenney'],
      styles: ['kenney-lowpoly-3d'],
      packs: [],
      subpacks: [],
    });
    const shown = await gm(['assets', 'scope', '--game', 'sample-game'], { cwd: root, env });
    expect(shown.out).toEqual(['include artist kenney', 'include style kenney-lowpoly-3d', 'pack kenney-mini-dungeon']);

    expect(await ids(['torch'])).not.toContain(SYNTY);
    expect(await ids(['orc'])).toContain(ORC);
    // From the workspace root, --game picks the scope.
    expect(await ids(['torch', '--game', 'sample-game'], root)).not.toContain(SYNTY);
    expect(await ids(['orc', '--game', 'sample-game'], root)).toContain(ORC);
    expect((await gm(['assets', 'search', 'torch', '--any-scope'], { cwd: game, env })).code).toBe(2);
    expect(await ids(['torch', '--any-scope', '--reason', 'compare packs'])).toContain(SYNTY);

    expect((await gm(['assets', 'scope', 'exclude', 'pack', 'kenney-mini-dungeon'], { cwd: game, env })).code).toBe(0);
    expect(await ids(['orc'])).not.toContain(ORC);
    expect((await gm(['assets', 'scope', 'drop', 'pack', 'kenney-mini-dungeon'], { cwd: game, env })).code).toBe(0);
    expect(await ids(['orc'])).toContain(ORC);
  });

  it('refuses a malformed id and a --game without a scope', async () => {
    const { root, game, env } = workspace();
    expect((await gm(['assets', 'scope', 'include', 'artist', 'Kenney'], { cwd: game, env })).code).toBe(2);
    expect((await gm(['assets', 'scope', 'include', 'subpack', 'kenney-mini-dungeon'], { cwd: game, env })).code).toBe(
      2,
    );
    expect((await gm(['assets', 'search', 'orc', '--game', 'sample-game'], { cwd: root, env })).code).toBe(2);
  });

  it('selects a named game from an otherwise ambiguous workspace', async () => {
    const { root, game, env } = workspace();
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    writeFileSync(join(root, 'package.json'), '{}');
    const cwd = join(game, 'src');
    mkdirSync(cwd);

    const implicit = await gm(['assets', 'scope'], { cwd, env });
    expect(implicit.err.join('\n')).toContain('ambiguous game location');
    const scope = await gm(['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon', '--game', 'sample-game'], {
      cwd,
      env,
    });
    expect(scope.code, scope.err.join('\n')).toBe(0);
    const results = await gm(['assets', 'search', 'orc', '--game', 'sample-game'], { cwd, env });
    expect(results.code, results.err.join('\n')).toBe(0);
    expect(results.out.join('\n')).toContain(ORC);
  });

  it.each(['', 'ogm'])(
    'keeps the scope of a game with its own repository in ./%s, whatever the folder is called',
    async (folder) => {
      const { root, game, env } = workspace();
      rmSync(game, { recursive: true });
      mkdirSync(join(root, folder), { recursive: true });
      writeFileSync(join(root, folder, 'gm.manifest.json'), '{}');
      for (const args of [[], ['--game', 'castle']])
        expect(
          (await gm(['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon', ...args], { cwd: root, env })).code,
        ).toBe(0);
      expect(existsSync(join(root, folder, 'assets.scope.json'))).toBe(true);
    },
  );

  it('never makes a folder for a game that is not there', async () => {
    const { root, env } = workspace();
    const args = ['assets', 'scope', 'include', 'pack', 'kenney-mini-dungeon', '--game', 'castel'];
    expect((await gm(args, { cwd: root, env })).code).toBe(2);
    expect(existsSync(join(root, 'games', 'castel'))).toBe(false);
  });
});
