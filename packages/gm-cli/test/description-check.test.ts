import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { GAME_DESCRIPTION_MAX_LENGTH } from '@ogm/contracts/game';
import { checkDescription } from '../src/description-check.js';
import { gm, tempDir } from './helpers.js';

it('reports an overlong game description', () => {
  const game = tempDir();
  const write = (description: string) => writeFileSync(join(game, 'gm.manifest.json'), JSON.stringify({ description }));
  write('a'.repeat(GAME_DESCRIPTION_MAX_LENGTH));
  expect(checkDescription(game)).toEqual([]);
  write('a'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1));
  expect(checkDescription(game)).toEqual([expect.stringContaining('description must be')]);
});

it('checks static TypeScript manifests and reports dynamic descriptions', () => {
  const game = tempDir();
  mkdirSync(join(game, 'src'));
  const path = join(game, 'src/manifest.ts');
  writeFileSync(path, `export const manifest = { description: '${'x'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1)}' };`);
  expect(checkDescription(game)).toEqual([expect.stringContaining('description must be')]);
  writeFileSync(path, 'export const manifest = { description: computeDescription() };');
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(path, 'export const manifest = { description };');
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(path, 'export const manifest = { ...defaults };');
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(path, `export const manifest = { ['description']: '${'x'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1)}' };`);
  expect(checkDescription(game)).toEqual([expect.stringContaining('description must be')]);
  writeFileSync(path, 'export const manifest = { [dynamicKey]: "hidden" };');
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(
    path,
    `export const manifest = { description: 'short', ['description']: '${'x'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1)}' };`,
  );
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(path, "export const manifest = { title: 'Game' };");
  expect(checkDescription(game)).toEqual([]);
});

it('checks the game module as well as JSON metadata', () => {
  const game = tempDir();
  mkdirSync(join(game, 'src'));
  writeFileSync(join(game, 'gm.manifest.json'), JSON.stringify({ description: 'Short description' }));
  writeFileSync(
    join(game, 'src/game.ts'),
    `export const game = { manifest: { description: '${'x'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1)}' } };`,
  );
  expect(checkDescription(game)).toEqual([expect.stringContaining('src/game.ts: description must be')]);
});

it('reports factories with conditional manifest returns as unchecked', () => {
  const game = tempDir();
  mkdirSync(join(game, 'src'));
  writeFileSync(
    join(game, 'src/game.ts'),
    "export function createGame() { if (mode) return { manifest: { description: 'hidden' } }; return { manifest: { description: 'short' } }; }",
  );
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
});

it('accepts a manifest imported from the checked JSON source', () => {
  const game = tempDir();
  mkdirSync(join(game, 'src'));
  writeFileSync(join(game, 'gm.manifest.json'), JSON.stringify({ description: 'Short description' }));
  writeFileSync(
    join(game, 'src/manifest.ts'),
    "import raw from '../gm.manifest.json'; export const manifest = raw as unknown as GameManifest;",
  );
  writeFileSync(
    join(game, 'src/game.ts'),
    "import { manifest } from './manifest.js'; export function createGame() { const module = { manifest }; return module; }",
  );
  expect(checkDescription(game)).toEqual([]);
  writeFileSync(
    join(game, 'src/game.ts'),
    "import { manifest } from './manifest.js'; export function createModule() { return { manifest }; }",
  );
  expect(checkDescription(game)).toEqual([]);
  writeFileSync(
    join(game, 'src/game.ts'),
    "import { manifest } from './manifest.js'; export const game = { manifest };",
  );
  expect(checkDescription(game)).toEqual([]);
  writeFileSync(
    join(game, 'src/game.ts'),
    "import { manifest } from './manifest.js'; export const game = { manifest, ...overrides };",
  );
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(join(game, 'src/game.ts'), "import { manifest } from './other.js'; export const game = { manifest };");
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(
    join(game, 'src/game.ts'),
    "import { manifest } from './manifest.js'; function unused() { const module = { manifest }; return module; } export function createGame() { return {}; }",
  );
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(
    join(game, 'src/game.ts'),
    'export function createGame() { const module = { manifest: { ...manifest, description: "too long" } }; return module; }',
  );
  expect(checkDescription(game)).toEqual([expect.stringContaining('unable to check description')]);
  writeFileSync(
    join(game, 'src/manifest.ts'),
    "import raw from '../gm.manifest.json'; export const manifest = { description: raw.description };",
  );
  writeFileSync(
    join(game, 'src/game.ts'),
    "import { manifest } from './manifest.js'; export const game = { manifest };",
  );
  expect(checkDescription(game)).toEqual([]);
});

it('reports an overlong description from gm check', async () => {
  const game = tempDir();
  writeFileSync(
    join(game, 'gm.manifest.json'),
    JSON.stringify({ description: 'x'.repeat(GAME_DESCRIPTION_MAX_LENGTH + 1) }),
  );
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: game });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const result = await gm(['check'], { cwd: game });
  expect(result.code, result.err.join('\n')).toBe(1);
  expect(result.err.join('\n')).toContain('description must be');
}, 90_000);
