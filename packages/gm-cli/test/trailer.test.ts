import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

vi.mock('../src/registry.js', async (original) => {
  const real = await original<typeof import('../src/registry.js')>();
  return {
    ...real,
    loadCommands: async () => {
      const { command } = await import('../src/commands/trailer/index.js');
      return new Map([[command.name, { ...command, file: 'commands/trailer/index.ts' }]]);
    },
  };
});

const captured = vi.hoisted(() => ({
  build: '',
  fps: 0,
  seconds: 0,
  menus: {} as unknown,
  portrait: false,
  bpm: undefined as number | undefined,
  musicId: undefined as string | undefined,
  musicStart: undefined as number | undefined,
}));
vi.mock('@ogm/gm-verify', async (original) => {
  const real = await original<typeof import('@ogm/gm-verify')>();
  return {
    ...real,
    captureTrailer: async (options: Parameters<typeof real.captureTrailer>[0]) => {
      captured.build = options.serveDir;
      captured.fps = options.fps ?? 30;
      captured.seconds = options.script[0]!.seconds;
      captured.menus = options.menus;
      captured.portrait = options.portrait === true;
      captured.bpm = options.bpm;
      captured.musicId = options.musicId;
      captured.musicStart = options.musicStart;
      expect(readFileSync(join(options.serveDir, 'a', 'asset.txt'), 'utf8')).toBe('fresh');
      return [join(options.outDir, 'trailer-landscape.mp4'), join(options.outDir, 'trailer-landscape.frames.json')];
    },
  };
});

it('builds the named game in test mode with staged assets before recording', async () => {
  const root = tempDir('gm-trailer-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(
    join(root, 'gm.manifest.json'),
    JSON.stringify({ id: 'demo', menus: { selectors: ["[data-screen='title']"] } }),
  );
  writeFileSync(join(root, 'scenes.json'), JSON.stringify([{ seconds: 15 }]));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      scripts: {
        prebuild: 'node stage.cjs',
        build: 'node build.cjs',
      },
    }),
  );
  writeFileSync(
    join(root, 'stage.cjs'),
    "const fs=require('fs');fs.mkdirSync('public/a',{recursive:true});fs.writeFileSync('public/a/asset.txt','fresh')",
  );
  writeFileSync(
    join(root, 'build.cjs'),
    "const fs=require('fs');const a=process.argv;if(!a.includes('--mode')||!a.includes('test'))process.exit(1);fs.cpSync('public',a.at(-1),{recursive:true})",
  );
  const result = await gm(
    [
      'trailer',
      'demo',
      '--script',
      'scenes.json',
      '--out',
      'media',
      '--fps',
      '15',
      '--bpm',
      '105.5',
      '--music-id',
      'match',
      '--music-start',
      '2.5',
    ],
    { cwd: root },
  );
  expect(result.code, result.err.join('\n')).toBe(0);
  expect(result.out.join('\n')).toContain('trailer-landscape.mp4');
  expect(captured).toMatchObject({
    fps: 15,
    seconds: 15,
    menus: { selectors: ["[data-screen='title']"], routes: [] },
    portrait: false,
    bpm: 105.5,
    musicId: 'match',
    musicStart: 2.5,
  });
  await gm(['trailer', 'demo', '--script', 'scenes.json', '--out', 'media', '--portrait'], { cwd: root });
  expect(captured.portrait).toBe(true);
  const published = await gm(['trailer', 'demo', '--script', 'scenes.json', '--out', 'public/media/', '--portrait'], {
    cwd: root,
  });
  expect(published.code).toBe(2);
  expect(published.err.join('\n')).toContain('not public/media');
  expect(existsSync(captured.build)).toBe(false);
  const json = await gm(['trailer', 'demo', '--script', 'scenes.json', '--out', 'media', '--json'], { cwd: root });
  expect(json.code).toBe(0);
  expect(json.out).toHaveLength(1);
  expect(JSON.parse(json.out[0]!)).toMatchObject({
    paths: [expect.stringContaining('trailer-landscape.mp4'), expect.stringContaining('trailer-landscape.frames.json')],
  });
}, 60_000);

it('checks the game media against the trailer standard and fails on a second cut', async () => {
  const root = tempDir('gm-trailer-check-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ id: 'demo' }));
  mkdirSync(join(root, 'public', 'media'), { recursive: true });
  writeFileSync(join(root, 'public', 'media', 'trailer-portrait.mp4'), '');
  const result = await gm(['trailer', 'demo', '--check', '--json'], { cwd: root });
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out[0]!)).toEqual({
    ok: false,
    failures: [
      'trailer-portrait.mp4 is a second trailer; a game ships only trailer-landscape.mp4',
      `trailer-landscape.mp4 is missing from ${join(root, 'public', 'media')}`,
    ],
  });
  mkdirSync(join(root, 'generated', 'public'), { recursive: true });
  const staged = await gm(['trailer', 'demo', '--check', '--json'], { cwd: root });
  expect(JSON.parse(staged.out[0]!)).toEqual({
    ok: false,
    failures: [`trailer-landscape.mp4 is missing from ${join(root, 'generated', 'public', 'media')}`],
  });
  const capture = await gm(['trailer', 'demo', '--check', '--out', 'media'], { cwd: root });
  expect(capture.code).toBe(2);
  const portrait = await gm(['trailer', 'demo', '--check', '--portrait'], { cwd: root });
  expect(portrait.code).toBe(2);
  expect(portrait.err.join('\n')).toContain('--check does not capture');
});

it('finds the song of a trailer by its sha256 in the game, never in review', async () => {
  const { songFinder } = await import('../src/trailer-songs.js');
  const root = tempDir('gm-trailer-song-');
  const sha256Of = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
  for (const [dir, name] of [
    ['public/a', 'theme.mp3'],
    ['review/1', 'joined.wav'],
  ] as const) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, name), name);
  }
  const joined = join(root, 'review/1/joined.wav');
  const ctx = { assetsRoot: null, blobRoot: null } as Parameters<typeof songFinder>[0];
  const find = await songFinder(ctx, root, join(root, 'none.json'), undefined, sha256Of);
  expect(find(sha256Of(join(root, 'public/a/theme.mp3')))).toBe(join(root, 'public/a/theme.mp3'));
  expect(find(sha256Of(joined))).toBeUndefined();
  const named = await songFinder(ctx, root, join(root, 'none.json'), joined, sha256Of);
  expect(named(sha256Of(joined))).toBeUndefined();
  const library = join(tempDir('gm-trailer-library-'), 'song.wav');
  writeFileSync(library, 'song');
  const outside = await songFinder(ctx, root, join(root, 'none.json'), library, sha256Of);
  expect(outside(sha256Of(library))).toBe(library);
});

it('refuses a manifest whose menu markers are malformed', async () => {
  const root = tempDir('gm-trailer-menus-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ id: 'demo', menus: { selectors: '.menu' } }));
  const result = await gm(['trailer', 'demo', '--check'], { cwd: root });
  expect(result.code).toBe(2);
  expect(result.err.join('\n')).toContain('invalid menus in gm.manifest.json');
});
