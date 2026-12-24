// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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
  expect(glue).not.toContain('GLctx.getError()');
  expect(glue).toContain('function ogmFbo()');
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

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`Missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error(`Unterminated function ${name}`);
}

type FakeGl = {
  _emscripten_glGetError(): number;
  _emscripten_glCheckFramebufferStatus(target: number): number;
  _emscripten_glBindFramebuffer(target: number, fb: number): void;
  _emscripten_glBindRenderbuffer(target: number, rb: number): void;
  _emscripten_glBindTexture(target: number, tex: number): void;
  _emscripten_glTexImage2D(
    target: number,
    level: number,
    internalFormat: number,
    width: number,
    height: number,
    border: number,
    format: number,
    type: number,
    pixels: number,
  ): void;
  _emscripten_glRenderbufferStorage(target: number, internalFormat: number, width: number, height: number): void;
  _emscripten_glFramebufferTexture2D(
    target: number,
    attachment: number,
    textarget: number,
    texture: number,
    level: number,
  ): void;
  _emscripten_glFramebufferRenderbuffer(
    target: number,
    attachment: number,
    renderbuffertarget: number,
    renderbuffer: number,
  ): void;
};

function createFakeGlHarness(glue: string) {
  const names = [
    '_emscripten_glGetError',
    '_emscripten_glCheckFramebufferStatus',
    '_emscripten_glActiveTexture',
    '_emscripten_glBindFramebuffer',
    '_emscripten_glBindRenderbuffer',
    '_emscripten_glBindTexture',
    '_emscripten_glTexImage2D',
    '_emscripten_glRenderbufferStorage',
    '_emscripten_glFramebufferTexture2D',
    '_emscripten_glFramebufferRenderbuffer',
    '_emscripten_glDeleteTextures',
    '_emscripten_glDeleteRenderbuffers',
    '_emscripten_glDeleteFramebuffers',
  ] as const;
  const body = `${extractFunction(glue, 'ogmFbo')}\n${names.map((name) => extractFunction(glue, name)).join('\n')}\nreturn {${names.join(',')}};`;
  const GL = {
    lastError: 0,
    framebuffers: [null, {}, {}, {}, {}, {}, {}],
    textures: [null, {}, {}, {}, {}, {}],
    renderbuffers: [null, {}, {}],
  };
  let status = 36053;
  const GLctx = {
    getError: vi.fn(() => 1282),
    checkFramebufferStatus: vi.fn(() => status),
    activeTexture: vi.fn(),
    bindFramebuffer: vi.fn(),
    bindRenderbuffer: vi.fn(),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    renderbufferStorage: vi.fn(),
    framebufferTexture2D: vi.fn(),
    framebufferRenderbuffer: vi.fn(),
    deleteTexture: vi.fn(),
    deleteRenderbuffer: vi.fn(),
    deleteFramebuffer: vi.fn(),
  };
  const gl = new Function('GL', 'GLctx', 'HEAP32', 'emscriptenWebGLGetTexPixelData', body)(
    GL,
    GLctx,
    new Int32Array(8),
    () => null,
  ) as FakeGl;
  return { GL, GLctx, gl, setStatus: (next: number) => (status = next) };
}

it('caches complete framebuffer formats and avoids GLctx.getError in patched love.js', async () => {
  await stageLove(config, pins);
  const glue = await readFile('public/runtime/love/love.js', 'utf8');
  const { GL, GLctx, gl, setStatus } = createFakeGlHarness(glue);
  const FRAMEBUFFER = 36160;
  const RENDERBUFFER = 36161;
  const TEXTURE_2D = 3553;
  const COLOR0 = 36064;
  const DEPTH = 36096;
  const RGBA = 6408;

  expect(gl._emscripten_glGetError()).toBe(0);
  GL.lastError = 1281;
  expect(gl._emscripten_glGetError()).toBe(1281);
  expect(gl._emscripten_glGetError()).toBe(0);
  expect(GLctx.getError).not.toHaveBeenCalled();

  // Complete format: asked once, answered from memory on the next canvas with the same format.
  gl._emscripten_glBindFramebuffer(FRAMEBUFFER, 1);
  gl._emscripten_glBindTexture(TEXTURE_2D, 1);
  gl._emscripten_glTexImage2D(TEXTURE_2D, 0, RGBA, 64, 64, 0, RGBA, 5121, 0);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 1, 0);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36053);
  expect(GLctx.checkFramebufferStatus).toHaveBeenCalledTimes(1);

  gl._emscripten_glBindFramebuffer(FRAMEBUFFER, 2);
  gl._emscripten_glBindTexture(TEXTURE_2D, 2);
  gl._emscripten_glTexImage2D(TEXTURE_2D, 0, RGBA, 128, 128, 0, RGBA, 5121, 0);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 2, 0);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36053);
  expect(GLctx.checkFramebufferStatus).toHaveBeenCalledTimes(1);

  // Distinct combination with a depth renderbuffer: asked once, then cached.
  gl._emscripten_glBindFramebuffer(FRAMEBUFFER, 3);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 1, 0);
  gl._emscripten_glBindRenderbuffer(RENDERBUFFER, 1);
  gl._emscripten_glRenderbufferStorage(RENDERBUFFER, 33189, 64, 64);
  gl._emscripten_glFramebufferRenderbuffer(FRAMEBUFFER, DEPTH, RENDERBUFFER, 1);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36053);
  expect(GLctx.checkFramebufferStatus).toHaveBeenCalledTimes(2);

  gl._emscripten_glBindFramebuffer(FRAMEBUFFER, 4);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 2, 0);
  gl._emscripten_glBindRenderbuffer(RENDERBUFFER, 2);
  gl._emscripten_glRenderbufferStorage(RENDERBUFFER, 33189, 128, 128);
  gl._emscripten_glFramebufferRenderbuffer(FRAMEBUFFER, DEPTH, RENDERBUFFER, 2);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36053);
  expect(GLctx.checkFramebufferStatus).toHaveBeenCalledTimes(2);

  // Unsupported format: never cached, reported every time.
  setStatus(36061);
  gl._emscripten_glBindFramebuffer(FRAMEBUFFER, 5);
  gl._emscripten_glBindTexture(TEXTURE_2D, 3);
  gl._emscripten_glTexImage2D(TEXTURE_2D, 0, RGBA, 2, 2, 0, RGBA, 5126, 0);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 3, 0);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36061);
  gl._emscripten_glBindTexture(TEXTURE_2D, 4);
  gl._emscripten_glTexImage2D(TEXTURE_2D, 0, RGBA, 2, 2, 0, RGBA, 5126, 0);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 4, 0);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36061);
  expect(GLctx.checkFramebufferStatus).toHaveBeenCalledTimes(4);

  // Unknown attachment (no texImage2D recorded): always asks GLctx even when complete.
  setStatus(36053);
  gl._emscripten_glBindFramebuffer(FRAMEBUFFER, 6);
  gl._emscripten_glFramebufferTexture2D(FRAMEBUFFER, COLOR0, TEXTURE_2D, 5, 0);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36053);
  expect(gl._emscripten_glCheckFramebufferStatus(FRAMEBUFFER)).toBe(36053);
  expect(GLctx.checkFramebufferStatus).toHaveBeenCalledTimes(6);
});
