import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import { gameHeaders } from '@ogm/contracts';
import { build } from 'esbuild';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

import type { EmscriptenConfigV1 } from '../../sdk/src/shim-emscripten/config.js';
import { emscriptenArtifactDigest, emscriptenStage } from '../../sdk/src/shim-emscripten/stage.js';
import { launch } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { registerShimConformance, type ShimObservation, type ShimSaveSample } from '../src/shims/conformance.js';

type FixtureSave = NonNullable<EmscriptenConfigV1['save']>;

interface FixtureHost {
  open(url: string, save: FixtureSave): Promise<void>;
  observe(): Promise<ShimObservation>;
  releaseStartup(): Promise<void>;
  input(held: boolean, start?: boolean, cancelPending?: boolean): Promise<void>;
  advance(ticks: number, disposed?: boolean): Promise<void>;
  escape(): Promise<void>;
  pauseCount(): number;
  flush(): Promise<void>;
  resume(): Promise<void>;
  setVolume(volume: number, mute: boolean): Promise<void>;
  dispose(): Promise<void>;
  restore(save: ShimSaveSample): Promise<boolean>;
  capture(): Promise<ShimSaveSample>;
  checkpoint(): Promise<ShimSaveSample>;
  read(): Promise<{ bytes: number[]; opaque: boolean }>;
  violations(): unknown[];
}

declare global {
  interface Window {
    ogmEmscriptenFixtureHost: FixtureHost;
  }
}

const fixtureRoot = fileURLToPath(new URL('../fixtures/shims/emscripten/', import.meta.url));
const contractsBrowser = createRequire(import.meta.url).resolve('@ogm/contracts/browser');
const zodBrowser = join(
  dirname(createRequire(new URL('../../sdk/package.json', import.meta.url)).resolve('zod/package.json')),
  'index.js',
);
const gamePath = '/d/synthetic/build/local-fixture/';
const sample: ShimSaveSample = { format: 1, slot: 'emscripten-fixture', bytes: [11, 4, 75] };
// An original WASM module with one mutable integer, tick() to increment it, and ticks() to read it.
const wasmCounter = Buffer.from(
  '0061736d010000000105016000017f03030200000606017f0141000b071002047469636b0000057469636b7300010a12020b00230041016a240023000b040023000b',
  'hex',
);
let browser: Browser | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let gameServer: Awaited<ReturnType<typeof serveGame>> | undefined;
let work: string | undefined;
let config: EmscriptenConfigV1;
let save: FixtureSave;

async function stageFrom(
  directory: string,
  configuration: EmscriptenConfigV1,
  inputs: { path: string; sha256: string }[],
) {
  const cwd = process.cwd();
  try {
    process.chdir(directory);
    return await emscriptenStage.stage(configuration, { upstreamVersion: configuration.sourceRevision, inputs });
  } finally {
    process.chdir(cwd);
  }
}

async function bundle(entry: string, outfile: string) {
  await build({
    entryPoints: [join(fixtureRoot, entry)],
    bundle: true,
    format: 'esm',
    outfile,
    plugins: [
      {
        name: 'fixture browser contracts',
        setup(api) {
          api.onResolve({ filter: /^@ogm\/contracts$/ }, () => ({ path: contractsBrowser }));
          api.onResolve({ filter: /^zod$/ }, () => ({ path: zodBrowser }));
        },
      },
    ],
  });
}

// The local opaque frame sends a null Origin. Serve its exact test files with the normal game CSP and explicit CORS.
async function serveGame(root: string, appOrigin: string) {
  const files = [
    ['index.html', 'text/html'],
    ['entry.mjs', 'application/javascript'],
    ['configuration.json', 'application/json'],
    ['runtime/sdl/fixture.mjs', 'application/javascript'],
    ['runtime/sdl/fixture.wasm', 'application/wasm'],
  ] as const;
  const responses = new Map<string, { contentType: string; body: Buffer }>(
    await Promise.all(
      files.map(
        async ([path, contentType]) =>
          [`${gamePath}${path}`, { contentType, body: await readFile(join(root, path)) }] as const,
      ),
    ),
  );
  const headers = { ...gameHeaders(appOrigin), 'Access-Control-Allow-Origin': '*' };
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const file = responses.get(path);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { ...headers, 'Content-Type': file.contentType }).end(file.body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    url: `${origin}${gamePath}index.html`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-emscripten-conformance-'));
  const compiled = join(work, 'compiled');
  const game = join(work, 'game');
  const host = join(work, 'host');
  await Promise.all([mkdir(compiled), mkdir(game), mkdir(host)]);
  const factory = await readFile(join(fixtureRoot, 'factory.mjs'));
  const sourceRevision = createHash('sha1').update(factory).digest('hex');
  const digests = [
    { path: 'fixture.mjs', sha256: createHash('sha256').update(factory).digest('hex') },
    { path: 'fixture.wasm', sha256: createHash('sha256').update(wasmCounter).digest('hex') },
  ];
  save = {
    saveSchemaVersion: sample.format,
    compatibility: {
      upstream: sourceRevision,
      engine: 'synthetic-wasm',
      game: sample.slot,
      mods: [],
      shim: 'emscripten-v1',
      format: 'fixture-memfs-v1',
      namespace: sample.slot,
    },
    memfs: { root: '/ogm-save', files: ['checkpoint.dat'] },
  };
  config = {
    version: 1,
    sourceRevision,
    artifactSha256: emscriptenArtifactDigest(digests),
    files: { factory: 'fixture.mjs', wasm: 'fixture.wasm' },
    mount: 'runtime/sdl',
    stage: { sourceDir: 'compiled', publicDir: 'game' },
    canvasId: 'game',
    viewport: { width: 320, height: 180 },
    audio: 'sdl3',
    input: { jump: { kind: 'key', scancode: 44, keycode: 32 } },
    save,
  };
  await Promise.all([
    writeFile(join(compiled, 'fixture.mjs'), factory),
    writeFile(join(compiled, 'fixture.wasm'), wasmCounter),
    writeFile(join(game, 'configuration.json'), JSON.stringify(config)),
    writeFile(join(game, 'index.html'), '<canvas id="game"></canvas><script type="module" src="entry.mjs"></script>'),
    writeFile(join(host, 'index.html'), '<script type="module" src="host.mjs"></script>'),
    bundle('entry.mjs', join(game, 'entry.mjs')),
    bundle('host.mjs', join(host, 'host.mjs')),
  ]);
  await stageFrom(
    work,
    config,
    digests.map(({ path, sha256 }) => ({ path: `compiled/${path}`, sha256 })),
  );
  hostServer = await serveStatic(host);
  gameServer = await serveGame(game, new URL(hostServer.url).origin);
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  browser = await launch(env.GM_VERIFY_SOFTWARE_GL === true, false, true, [
    '--autoplay-policy=no-user-gesture-required',
  ]);
});

afterAll(async () => {
  await Promise.all([browser?.close(), gameServer?.close(), hostServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

async function rejectInvalidInput() {
  const temp = await mkdtemp(join(tmpdir(), 'ogm-emscripten-stage-rejection-'));
  try {
    await expect(
      stageFrom(temp, { ...config, files: { ...config.files, factory: '../fixture.mjs' } }, []),
    ).rejects.toThrow('relative POSIX path');
    return { rejected: true, outputs: (await readdir(temp)).length };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

registerShimConformance(test, {
  name: 'opaque synthetic Emscripten/WASM',
  saved: sample,
  stages: true,
  async open() {
    const page = await browser!.newPage({ serviceWorkers: 'block' });
    const external: string[] = [];
    const pageErrors: string[] = [];
    const allowedOrigins = new Set([new URL(hostServer!.url).origin, gameServer!.origin]);
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (allowedOrigins.has(new URL(url).origin)) await route.continue();
      else {
        external.push(url);
        await route.abort();
      }
    });
    const openFrame = () =>
      page.evaluate(({ url, save }) => window.ogmEmscriptenFixtureHost.open(url, save), { url: gameServer!.url, save });
    try {
      await page.goto(hostServer!.url);
      await page.waitForFunction(() => typeof window.ogmEmscriptenFixtureHost === 'object');
      await openFrame();
    } catch (error) {
      await page.close();
      throw error;
    }
    let held = false;
    let disposed = false;
    const releaseStartup = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    const advance = (ticks: number) =>
      page.evaluate(({ ticks, disposed }) => window.ogmEmscriptenFixtureHost.advance(ticks, disposed), {
        ticks,
        disposed,
      });
    const restore = (captured: ShimSaveSample) =>
      page.evaluate((captured) => window.ogmEmscriptenFixtureHost.restore(captured), captured);
    const capture = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.capture());
    return {
      observe: () => page.evaluate(() => window.ogmEmscriptenFixtureHost.observe()),
      releaseStartup,
      advance,
      async press(value) {
        held = value;
        await page.evaluate((held) => window.ogmEmscriptenFixtureHost.input(held), held);
      },
      async pause(source) {
        const prior = await page.evaluate(() => window.ogmEmscriptenFixtureHost.pauseCount());
        if (source === 'escape') await page.evaluate(() => window.ogmEmscriptenFixtureHost.escape());
        else await page.evaluate((held) => window.ogmEmscriptenFixtureHost.input(held, true), held);
        await page.waitForFunction((prior) => window.ogmEmscriptenFixtureHost.pauseCount() > prior, prior);
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.flush());
        if (source === 'start') await page.evaluate((held) => window.ogmEmscriptenFixtureHost.input(held, false), held);
      },
      async blur() {
        held = false;
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.input(false, false, true));
      },
      resume: () => page.evaluate(() => window.ogmEmscriptenFixtureHost.resume()),
      setVolume: (volume, mute) =>
        page.evaluate(([volume, mute]) => window.ogmEmscriptenFixtureHost.setVolume(volume, mute), [
          volume,
          mute,
        ] as const),
      async dispose() {
        disposed = true;
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.dispose());
      },
      async close() {
        try {
          expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.violations())).toEqual([]);
          expect(external).toEqual([]);
          expect(pageErrors).toEqual([]);
        } finally {
          await page.close();
        }
      },
      save: {
        restore,
        capture,
        async reopen(captured) {
          await openFrame();
          expect(await restore(captured)).toBe(true);
          await releaseStartup();
          await advance(1);
          expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.read())).toEqual({
            bytes: captured.bytes,
            opaque: true,
          });
          return capture();
        },
      },
      stage: { rejectInvalidInput },
    };
  },
});

test('persists startup checkpoint bytes and restores them in a fresh opaque frame', async () => {
  const page = await browser!.newPage({ serviceWorkers: 'block' });
  const external: string[] = [];
  const allowedOrigins = new Set([new URL(hostServer!.url).origin, gameServer!.origin]);
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (allowedOrigins.has(new URL(url).origin)) await route.continue();
    else {
      external.push(url);
      await route.abort();
    }
  });
  try {
    await page.goto(hostServer!.url);
    await page.waitForFunction(() => typeof window.ogmEmscriptenFixtureHost === 'object');
    const startupUrl = new URL(gameServer!.url);
    startupUrl.searchParams.set('checkpointOnStart', '1');
    await page.evaluate(({ url, save }) => window.ogmEmscriptenFixtureHost.open(url, save), {
      url: startupUrl.href,
      save,
    });
    expect(await page.evaluate((seed) => window.ogmEmscriptenFixtureHost.restore(seed), sample)).toBe(true);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    const checkpoint = await page.evaluate(() => window.ogmEmscriptenFixtureHost.checkpoint());
    expect(checkpoint).toEqual({ ...sample, bytes: [64, 15, 8] });
    expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.capture())).toEqual(checkpoint);
    await page.evaluate(({ url, save }) => window.ogmEmscriptenFixtureHost.open(url, save), {
      url: gameServer!.url,
      save,
    });
    expect(await page.evaluate((value) => window.ogmEmscriptenFixtureHost.restore(value), checkpoint)).toBe(true);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1));
    expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.read())).toEqual({
      bytes: checkpoint.bytes,
      opaque: true,
    });
    expect(external).toEqual([]);
    expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.violations())).toEqual([]);
  } finally {
    await page.close();
  }
});
