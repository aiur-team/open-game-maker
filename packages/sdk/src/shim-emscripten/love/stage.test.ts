// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { stageLove } from './stage.js';

const sourceRevision = '1234567890abcdef1234567890abcdef12345678';
const game = {
  'main.lua': 'function love.draw() end\n',
  'conf.lua': 'function love.conf(t) t.identity = "original" end\n',
  'lib/example.lua': 'return 42\n',
};
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const pins = {
  upstreamVersion: sourceRevision,
  inputs: Object.entries(game).map(([path, contents]) => ({ path: `game/${path}`, sha256: digest(contents) })),
};
const config = {
  version: 1 as const,
  sourceRevision,
  gameDir: 'game',
  identity: 'fixture',
  saveFiles: ['save.dat'],
  keys: { jump: { code: 'Space', key: ' ', keyCode: 32 } },
  textInput: { kind: 'name' as const, maxLength: 16 },
  canvasId: 'game',
  viewport: { width: 320, height: 180 },
  mount: 'runtime/love',
  publicDir: 'public',
};
let root: string;
const cwd = process.cwd();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-love-stage-'));
  await mkdir(join(root, 'game/lib'), { recursive: true });
  for (const [path, contents] of Object.entries(game)) await writeFile(join(root, 'game', path), contents);
  process.chdir(root);
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(root, { recursive: true, force: true });
});

it('publishes the Node staging entry', async () => {
  const manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) as {
    exports: Record<string, { types: string; import: string }>;
  };
  expect(manifest.exports['./shim-emscripten/love']).toEqual({
    types: './dist/shim-emscripten/love/stage.d.ts',
    import: './dist/shim-emscripten/love/stage.js',
  });
});

it('stages the pinned engine and a deterministic archive without modifying the game', async () => {
  const first = await stageLove(config, pins);
  const archive = await readFile('public/runtime/love/game.love');
  const files = unzipSync(archive);
  expect(strFromU8(files['game-main.lua']!)).toBe(game['main.lua']);
  expect(strFromU8(files['game-conf.lua']!)).toBe(game['conf.lua']);
  expect(strFromU8(files['lib/example.lua']!)).toBe(game['lib/example.lua']);
  expect(strFromU8(files['main.lua']!)).toContain('game-main');
  expect(strFromU8(files['conf.lua']!)).toContain('game-conf');
  expect(await readFile('game/main.lua', 'utf8')).toBe(game['main.lua']);
  expect(first.config.runtime.saveRoot).toBe('/home/web_user/love/fixture');
  expect(first.config.args).toEqual(['/game.love']);

  const second = await stageLove({ ...config, publicDir: 'other' }, pins);
  const repeated = await readFile('other/runtime/love/game.love');
  expect(digest(repeated)).toBe(digest(archive));
  expect(second.outputs.find((entry) => entry.path.endsWith('/game.love'))?.sha256).toBe(digest(archive));

  const glue = await readFile('public/runtime/love/love.js', 'utf8');
  expect(glue).not.toContain('eval(UTF8ToString(ptr))');
  expect(glue).not.toContain('FS.mount(IDBFS,{},"/home/web_user/love")');
  expect(glue).toContain('SDL_EMSCRIPTEN_KEYBOARD_ELEMENT');
  expect(glue).toContain('fullscreenEnabled:function(){return false}');
  expect(glue).not.toContain('document.fullscreenEnabled||document.webkitFullscreenEnabled');
});

it('rejects modified or unpinned game files before publishing', async () => {
  await writeFile('game/main.lua', 'modified');
  await expect(stageLove(config, pins)).rejects.toThrow(/pin|digest/i);
  expect(await readdir(root)).toEqual(['game']);
});

it('keeps saves compatible across source revisions until their compatibility version changes', async () => {
  const first = await stageLove(config, pins);
  const nextRevision = 'abcdef1234567890abcdef1234567890abcdef12';
  const next = await stageLove(
    { ...config, sourceRevision: nextRevision, publicDir: 'next' },
    { ...pins, upstreamVersion: nextRevision },
  );
  expect(next.config.save?.compatibility).toEqual(first.config.save?.compatibility);
  const changed = await stageLove(
    { ...config, sourceRevision: nextRevision, publicDir: 'changed', saveCompatibility: 'format-2' },
    { ...pins, upstreamVersion: nextRevision },
  );
  expect(changed.config.save?.compatibility).not.toEqual(first.config.save?.compatibility);
});

it.each(['', 'x'.repeat(201)])('rejects invalid save compatibility %s at staging', async (saveCompatibility) => {
  await expect(stageLove({ ...config, saveCompatibility }, pins)).rejects.toThrow(/compatibility/i);
});

it('rejects names reserved for the boot layer', async () => {
  await writeFile('game/game-main.lua', 'would be overwritten');
  const conflict = {
    ...pins,
    inputs: [...pins.inputs, { path: 'game/game-main.lua', sha256: digest('would be overwritten') }],
  };
  await expect(stageLove(config, conflict)).rejects.toThrow(/reserved|conflict/i);
  expect(await readdir(root)).toEqual(['game']);
});

it('rejects symbolic-link inputs even when their target bytes match a pin', async () => {
  await symlink(join(root, 'game/main.lua'), join(root, 'game/link.lua'));
  const linked = { ...pins, inputs: [...pins.inputs, { path: 'game/link.lua', sha256: digest(game['main.lua']) }] };
  await expect(stageLove(config, linked)).rejects.toThrow(/regular file|plain directory/i);
  expect(await readdir(root)).toEqual(['game']);
});
