import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkGameLocation } from '../src/commands/check/index.js';
import { gameDir } from '../src/outbox.js';
import { gm, tempDir } from './helpers.js';
import { emptyLibrary } from './assets-fixture.js';

function fork() {
  const root = tempDir('overlay-game-');
  const overlay = join(root, 'ogm');
  mkdirSync(join(root, 'game'), { recursive: true });
  mkdirSync(overlay);
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(join(root, 'package.json'), '{"name":"upstream"}');
  writeFileSync(join(overlay, 'gm.manifest.json'), '{}');
  return { root, overlay };
}

it('keeps ownership at the fork root and selects the overlay for static checks', () => {
  const { root, overlay } = fork();
  for (const cwd of [root, overlay, join(root, 'game')]) {
    expect(gameDir(cwd, root)).toBe(root);
    expect(checkGameLocation(cwd)).toEqual({ checkDir: overlay, game: overlay, standalone: true });
  }
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  expect(() => checkGameLocation(overlay)).toThrow('ambiguous standalone layout');
});

it('checks and builds a root-relative vendored asset from the overlay lock', async () => {
  const { root, overlay } = fork();
  const bytes = 'fixture';
  const sha = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(root, 'game/item.woff2'), bytes);
  writeFileSync(
    join(overlay, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:fixture/font/item',
          path: 'game/item.woff2',
          sha256: sha,
          source: 'vendored',
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'Fixture',
            attribution: 'none',
            source: { label: 'upstream' },
          },
          added: '2026-12-15',
        },
      ],
    }),
  );
  const env = { OGM_ASSETS_ROOT: emptyLibrary() };
  for (const cwd of [root, overlay]) {
    const checked = await gm(['check', 'assets', '--repo-visibility', 'private'], { cwd, env });
    expect(checked.err, checked.out.join('\n')).toEqual([]);
    expect(checked.code).toBe(0);
    const built = await gm(['build', 'assets', '--no-cache'], { cwd, env });
    expect(built.code, built.err.join('\n')).toBe(0);
  }
  expect(readFileSync(join(overlay, 'public/a', `${sha}.woff2`), 'utf8')).toBe(bytes);
  expect(existsSync(join(root, 'public'))).toBe(false);
  writeFileSync(join(root, 'game/item.woff2'), 'changed');
  expect((await gm(['check', 'assets', '--repo-visibility', 'private'], { cwd: root, env })).code).toBe(1);
});

it('checks presentation images against the overlay manifest', async () => {
  const { root, overlay } = fork();
  for (const cwd of [root, overlay, join(root, 'game')]) {
    const checked = await gm(['check', 'images'], { cwd });
    expect(checked.err).toEqual([]);
    expect(checked.code).toBe(0);
  }
});

it('refuses a linked overlay marker before using its metadata', () => {
  const root = tempDir();
  const target = tempDir();
  writeFileSync(join(target, 'gm.manifest.json'), '{}');
  symlinkSync(target, join(root, 'ogm'));
  expect(() => gameDir(root, root)).toThrow('ogm must be a real directory');
});
