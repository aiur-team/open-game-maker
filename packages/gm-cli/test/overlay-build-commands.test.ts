import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { measureCuePeaks } from '../src/commands/check/audio.js';
import { preparedLibrary, WALL } from './assets-fixture.js';
import { gm } from './helpers.js';
import { fork } from './overlay-fork.js';

/* The browser and the host capture queue; every folder these commands choose is recorded and asserted (#3676). */
const seen = vi.hoisted(() => ({
  served: [] as string[],
  outDirs: [] as string[],
  queued: [] as { root: string; serveDir: string }[],
  replayed: [] as string[],
  exported: [] as string[],
}));
const passed = { gate: 'L1', ok: true, durationMs: 1, checks: [] };
vi.mock('@ogm/gm-verify', async (original) => ({
  ...(await original<typeof import('@ogm/gm-verify')>()),
  serveStatic: async (dir: string) => {
    seen.served.push(dir);
    return { url: 'http://127.0.0.1:1/', close: async () => {} };
  },
  runBoot: async ({ outDir }: { outDir: string }) => {
    seen.outDirs.push(outDir);
    return passed;
  },
  runL1: async (root: string, options: { serveDir: string; outDir: string }) => {
    seen.served.push(options.serveDir);
    seen.outDirs.push(root, options.outDir);
    return passed;
  },
  simulate: async ({ outDir }: { outDir: string }) => {
    seen.outDirs.push(outDir);
    throw new Error('simulated');
  },
  replaySessionBuild: async (_replay: unknown, { dist }: { dist: string }) => {
    seen.replayed.push(dist);
    return { matched: 1 };
  },
  submitRequest: (root: string, request: { serveDir: string }) => {
    seen.queued.push({ root, serveDir: request.serveDir });
    return root;
  },
  waitForReport: async () => ({ verdict: 'error', error: 'no browser here', frames: [] }),
  acquireSlot: async () => ({ release: () => {} }),
  launch: async () => {
    throw new Error('no browser here');
  },
}));
vi.mock('../src/offline-export/inputs.js', () => ({
  stageOfflineInputs: async (source: string) => {
    seen.exported.push(source);
    throw new Error('staged');
  },
}));

beforeEach(() => {
  for (const list of Object.values(seen)) list.length = 0;
});

const QUEUE = { GM_VERIFY_QUEUE: '1' };

const start = async (place: string) => {
  const game = await fork();
  const cwd = join(game.root, place);
  const put = (path: string, content: object | string) => {
    mkdirSync(dirname(join(game.root, path)), { recursive: true });
    writeFileSync(join(game.root, path), typeof content === 'string' ? content : JSON.stringify(content));
    return relative(cwd, join(game.root, path));
  };
  return { ...game, cwd, put };
};

const PLACES = ['.', 'ogm', 'game'];

describe.each(PLACES)('on an overlay fork, from %s', { timeout: 60_000 }, (place) => {
  it('gm check boot, test, perf and sim use the overlay build and keep their output in the overlay', async () => {
    const { ogm, cwd } = await start(place);
    expect((await gm(['check', 'boot'], { cwd })).code).toBe(0);
    expect((await gm(['test'], { cwd })).code).toBe(0);
    await gm(['perf'], { cwd });
    await expect(gm(['sim', '.'], { cwd })).rejects.toThrow('simulated');
    /* Boot, test's own boot and its run, perf, sim. */
    expect(seen.served).toEqual(Array.from({ length: 5 }, () => join(ogm, 'dist')));
    expect(seen.outDirs).toEqual([
      join(ogm, 'shots/boot'),
      join(ogm, 'shots/boot'),
      ogm,
      join(ogm, 'shots/test'),
      join(ogm, 'shots/sim'),
    ]);
  });

  it('gm check boot queues at the fork root and keeps a typed folder relative to the caller', async () => {
    const { root, cwd } = await start(place);
    await gm(['check', 'boot'], { cwd, env: QUEUE });
    await gm(['check', 'boot', '--dist', 'mine'], { cwd });
    expect(seen.queued).toEqual([{ root, serveDir: 'ogm/dist' }]);
    expect(seen.served).toEqual([join(cwd, 'mine')]);
  });

  it('gm replay and gm export html read the overlay build', async () => {
    const { ogm, cwd, put } = await start(place);
    const session = {
      version: 1,
      meta: {
        ...{ game: 'lantern', buildId: 'build-1', seed: 4, mode: 'play', replayable: true },
        device: { w: 390, h: 844, dpr: 2 },
      },
      inputs: [],
      keyframes: [{ tick: 0, state: {}, fingerprint: '0'.repeat(64) }],
      events: [],
    };
    const replayed = await gm(['replay', put('sessions/one.json', session)], { cwd });
    expect(replayed.err).toEqual([]);
    expect(seen.replayed).toEqual([join(ogm, 'dist')]);
    await expect(gm(['export', 'html'], { cwd })).rejects.toThrow('staged');
    expect(seen.exported).toEqual([join(ogm, 'dist')]);
  });

  it('gm export, sprite from-model, check audio and trailer read the overlay game', async () => {
    const { cwd, put } = await start(place);
    const portable = await gm(['export', '--profile', 'mini'], { cwd });
    expect(portable.err.join('\n')).toContain('gm.manifest.json: mini does not provide required capability');
    put('ogm/gm.lock.json', { pov: 'top-down' });
    const sprite = await gm(['sprite', 'from-model', WALL], { cwd });
    expect(sprite.err.join('\n')).toContain('requires a game with an isometric view');
    put('ogm/public/assets/manifest.json', { assets: { hit: { file: { '*': 'hit.wav' } } } });
    /* A folder in place of the sound: found, and refused before ffmpeg is needed. */
    put('ogm/public/assets/hit.wav/x', '');
    await expect(measureCuePeaks({ cwd } as GmContext)).rejects.toThrow('audio cue hit');
    const trailer = await gm(['trailer', 'lantern', '--check', '--song', 'none.wav'], { cwd });
    expect(trailer.err.join('\n')).toContain('none.wav was not found');
  });
});

describe.each(PLACES)('in the scenes and tickets of an overlay fork, from %s', { timeout: 60_000 }, (place) => {
  it('gm scene pull finds the scenes of the overlay game', async () => {
    const { cwd } = await start(place);
    const result = await gm(['scene', 'pull', 'lantern', 'cave'], { cwd });
    expect(result.err.join('\n')).not.toContain('no game lantern');
  });

  it('gm scenery edits and renders the overlay scene', async () => {
    const { root, ogm, cwd } = await start(place);
    const env = { OGM_ASSETS_ROOT: preparedLibrary() };
    await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], { cwd, env });
    expect((await gm(['scenery', 'add', 'north', WALL, '--position', '0,0,0'], { cwd, env })).err).toEqual([]);
    expect((await gm(['scenery', 'move', 'north', '--position', '1,2,3'], { cwd, env })).err).toEqual([]);
    expect((await gm(['scenery', 'list'], { cwd, env })).out.join('\n')).toContain(`north  ${WALL}  1,2,3`);
    expect(existsSync(join(root, 'scenery.json'))).toBe(false);
    const rendered = await gm(['scenery', 'render'], { cwd, env: { ...env, ...QUEUE } });
    expect(rendered.err.join('\n')).toContain('no browser here');
    expect(seen.queued).toEqual([{ root, serveDir: expect.stringMatching(/^ogm\/\.gm-scenery-/u) }]);
    expect(readdirSync(ogm).filter((name) => name.startsWith('.gm-scenery-'))).toEqual([]);
  });

  it('gm check --body finds a changed source and reads a recipe in the overlay', async () => {
    const { root, cwd, put } = await start(place);
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
    git('branch', 'base');
    put('ogm/src/main.ts', 'export {};');
    put('ogm/art/round-1/recipe.json', { one: 1 });
    git('add', '-A');
    git('commit', '-qm', 'change');
    const body = relative(cwd, join(root, 'body.md'));
    const check = async (...flags: string[]) =>
      (await gm(['check', '--body', body, '--base', 'base', ...flags], { cwd })).err.join('\n');
    expect(await check('--lane', 'creative', '--phase', 'mock')).toContain('change game source: ogm/src/main.ts');
    expect(await check('--lane', 'clone')).toContain('ogm/art/round-1/recipe.json is not a valid sprite-forge recipe');
    expect(await check('--lane', 'creative', '--phase', 'prototype')).toContain('in ogm/review/decisions.json');
  });
});
