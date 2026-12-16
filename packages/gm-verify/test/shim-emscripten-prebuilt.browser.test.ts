import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import { build } from 'esbuild';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { frameBootstrap } from '../../../services/games-host/src/frame-bootstrap.js';
import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from '../../../services/games-host/src/audio-output.js';
import type { EmscriptenConfigV1, EmscriptenPrebuiltConfigV1 } from '../../sdk/src/shim-emscripten/config.js';
import { emscriptenArtifactDigest, emscriptenStage } from '../../sdk/src/shim-emscripten/stage.js';
import { launch } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { registerShimConformance, type ShimObservation, type ShimSaveSample } from '../src/shims/conformance.js';
import { registerRuntimeRegressionChecks } from '../fixtures/shims/emscripten-prebuilt/checks.js';

type FixtureSave = NonNullable<EmscriptenConfigV1['save']>;
interface FixtureHost {
  open(url: string, save: FixtureSave): Promise<void>;
  observe(): Promise<
    ShimObservation & {
      audioState: string;
      gamepads: number;
      realTicks: number;
      resets: number;
      xhrAttempts: number;
      fixtureVersion: number;
    }
  >;
  releaseStartup(): Promise<void>;
  input(held: boolean, start?: boolean, cancelPending?: boolean): Promise<void>;
  advance(ticks: number, disposed?: boolean): Promise<void>;
  escape(): Promise<void>;
  pauseCount(): number;
  saveCount(): number;
  physicalKeys(): number;
  flush(): Promise<void>;
  resume(): Promise<void>;
  setVolume(volume: number, mute: boolean): Promise<void>;
  dispose(): Promise<void>;
  restore(save: ShimSaveSample): Promise<boolean>;
  capture(): Promise<ShimSaveSample>;
  checkpoint(): Promise<ShimSaveSample>;
  writeSave(bytes: number[]): Promise<void>;
  audioRms(): number;
  writeThenCapture(bytes: number[]): Promise<{ save: ShimSaveSample; elapsed: number }>;
  writeThenSuspend(bytes: number[]): Promise<{ save: ShimSaveSample; elapsed: number }>;
  writeThenPagehide(bytes: number[]): Promise<{
    save: ShimSaveSample;
    elapsed: number;
    posted: number;
    disposed: number;
  }>;
  read(): Promise<{ bytes: number[]; payload: number[]; opaque: boolean }>;
  violations(): unknown[];
}
declare global {
  interface Window {
    ogmEmscriptenFixtureHost: FixtureHost;
  }
}

const fixtureRoot = fileURLToPath(new URL('../fixtures/shims/emscripten-prebuilt/', import.meta.url));
const contractsBrowser = createRequire(import.meta.url).resolve('@ogm/contracts/browser');
const zodBrowser = join(
  dirname(createRequire(new URL('../../sdk/package.json', import.meta.url)).resolve('zod/package.json')),
  'index.js',
);
const sample: ShimSaveSample = { format: 1, slot: 'prebuilt-fixture', bytes: [11, 4, 75] };
const payload = [74, 65, 82, 33];
const wasm = Buffer.from(
  '0061736d010000000105016000017f03030200000606017f0141000b071002047469636b0000057469636b7300010a12020b00230041016a240023000b040023000b',
  'hex',
);
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
let browser: Browser | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let bootstrap: Awaited<ReturnType<typeof serveBootstrap>> | undefined;
let work: string;
let config: EmscriptenPrebuiltConfigV1;
let save: FixtureSave;
let inputs: { path: string; sha256: string }[];

async function stageFrom(directory: string, value: EmscriptenPrebuiltConfigV1) {
  const cwd = process.cwd();
  try {
    process.chdir(directory);
    return await emscriptenStage.stage(value, { upstreamVersion: value.sourceRevision, inputs });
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

async function serveBootstrap(appOrigin: string) {
  const runtime = (
    await build({
      entryPoints: [fileURLToPath(new URL('../../host/src/frame-runtime.ts', import.meta.url))],
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'OGMFrameRuntime',
      platform: 'browser',
    })
  ).outputFiles[0]!.text;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers))
        if (typeof value === 'string') headers.set(key, value);
      const path = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (path.pathname !== '/frame-bootstrap/game/build/index.html' || request.method !== 'POST') {
        response.writeHead(404).end();
        return;
      }
      const incoming = new Request(`http://127.0.0.1${path.pathname}`, {
        method: 'POST',
        headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      void frameBootstrap(incoming, appOrigin, 'game', 'build', runtime)
        .then(async (result) => {
          result.headers.forEach((value, key) => response.setHeader(key, value));
          response.writeHead(result.status).end(await result.text());
        })
        .catch(() => response.writeHead(500).end());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    url: `${origin}/frame-bootstrap/game/build/index.html`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function prepareFixture() {
  work = await mkdtemp(join(tmpdir(), 'ogm-prebuilt-frame-'));
  const compiled = join(work, 'compiled');
  const host = join(work, 'host');
  const assets = join(host, 'assets');
  await Promise.all([mkdir(compiled), mkdir(host)]);
  await mkdir(assets);
  const glue = await readFile(join(fixtureRoot, 'factory.js'));
  const sourceRevision = createHash('sha1').update(glue).digest('hex');
  const entries = [
    { path: 'fixture.js', sha256: sha256(glue) },
    { path: 'fixture.wasm', sha256: sha256(wasm) },
    { path: 'fixture.love', sha256: sha256(Uint8Array.from(payload)) },
  ];
  inputs = entries.map(({ path, sha256 }) => ({ path: `compiled/${path}`, sha256 }));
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
    artifactSha256: emscriptenArtifactDigest(entries),
    mount: 'runtime/sdl',
    stage: { sourceDir: 'compiled', publicDir: 'host/assets' },
    canvasId: 'game',
    viewport: { width: 320, height: 180 },
    audio: 'openal',
    input: { jump: { kind: 'key', code: 'Space', key: ' ', keyCode: 32 } },
    save,
    runtime: {
      kind: 'prebuilt',
      glue: 'fixture.js',
      wasm: 'fixture.wasm',
      factoryGlobal: 'FixtureFactory',
      patches: [
        { anchor: 'const fixtureVersion = 1;', replacement: 'const fixtureVersion = 2;', what: 'fixture marker' },
      ],
      pause: 'pauseMainLoop',
      saveRoot: '/ogm-save',
      payloads: [{ path: '/game.love', file: 'fixture.love' }],
    },
  };
  await Promise.all([
    writeFile(join(compiled, 'fixture.js'), glue),
    writeFile(join(compiled, 'fixture.wasm'), wasm),
    writeFile(join(compiled, 'fixture.love'), Uint8Array.from(payload)),
    writeFile(join(assets, 'configuration.json'), JSON.stringify(config)),
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${AUDIO_OUTPUT_FILE}"></script><canvas id="game"></canvas><script type="module" src="entry.mjs"></script>`,
    ),
    writeFile(join(assets, AUDIO_OUTPUT_FILE), AUDIO_OUTPUT),
    writeFile(join(host, 'index.html'), '<script type="module" src="host.mjs"></script>'),
    bundle('entry.mjs', join(assets, 'entry.mjs')),
    bundle('host.mjs', join(host, 'host.mjs')),
  ]);
  await stageFrom(work, config);
  hostServer = await serveStatic(host);
  bootstrap = await serveBootstrap(new URL(hostServer.url).origin);
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  browser = await launch(env.GM_VERIFY_SOFTWARE_GL === true, false, true, [
    '--autoplay-policy=no-user-gesture-required',
  ]);
}

beforeAll(prepareFixture);
afterAll(async () => {
  await Promise.all([browser?.close(), bootstrap?.close(), hostServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

async function openPage(): Promise<{ page: Page; external: string[]; errors: string[] }> {
  const page = await browser!.newPage({ serviceWorkers: 'block' });
  const external: string[] = [];
  const errors: string[] = [];
  const allowed = new Set([new URL(hostServer!.url).origin, bootstrap!.origin]);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (allowed.has(new URL(url).origin)) await route.continue();
    else {
      external.push(url);
      await route.abort();
    }
  });
  await page.goto(hostServer!.url);
  await page.waitForFunction(() => typeof window.ogmEmscriptenFixtureHost === 'object');
  await page.evaluate(({ url, save }) => window.ogmEmscriptenFixtureHost.open(url, save), {
    url: bootstrap!.url,
    save,
  });
  return { page, external, errors };
}

async function rejectInvalidInput() {
  const directory = await mkdtemp(join(tmpdir(), 'ogm-prebuilt-bad-anchor-'));
  try {
    await mkdir(join(directory, 'compiled'));
    for (const path of ['fixture.js', 'fixture.wasm', 'fixture.love'])
      await writeFile(join(directory, 'compiled', path), await readFile(join(work, 'compiled', path)));
    const bad = {
      ...config,
      runtime: {
        ...config.runtime,
        patches: [{ anchor: 'missing anchor', replacement: '', what: 'fixture missing anchor' }],
      },
    } satisfies EmscriptenPrebuiltConfigV1;
    await expect(stageFrom(directory, bad)).rejects.toThrow('fixture missing anchor');
    const output = join(directory, 'host', 'assets', 'runtime');
    const files = await readdir(output).catch(() => []);
    return { rejected: true, outputs: files.length };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

registerRuntimeRegressionChecks(openPage, sample);

registerShimConformance(test, {
  name: 'games-host synthetic prebuilt Emscripten',
  saved: sample,
  stages: true,
  async open() {
    const { page, external, errors } = await openPage();
    let held = false;
    let disposed = false;
    const open = () =>
      page.evaluate(({ url, save }) => window.ogmEmscriptenFixtureHost.open(url, save), { url: bootstrap!.url, save });
    const restore = (value: ShimSaveSample) =>
      page.evaluate((value) => window.ogmEmscriptenFixtureHost.restore(value), value);
    const capture = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.capture());
    const release = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    const advance = (ticks: number) =>
      page.evaluate(({ ticks, disposed }) => window.ogmEmscriptenFixtureHost.advance(ticks, disposed), {
        ticks,
        disposed,
      });
    return {
      observe: () => page.evaluate(() => window.ogmEmscriptenFixtureHost.observe()),
      releaseStartup: release,
      advance,
      async press(value) {
        held = value;
        await page.evaluate((value) => window.ogmEmscriptenFixtureHost.input(value), value);
      },
      async pause(source) {
        const prior = await page.evaluate(() => window.ogmEmscriptenFixtureHost.pauseCount());
        if (source === 'escape') await page.evaluate(() => window.ogmEmscriptenFixtureHost.escape());
        else await page.evaluate((value) => window.ogmEmscriptenFixtureHost.input(value, true), held);
        await page.waitForFunction((count) => window.ogmEmscriptenFixtureHost.pauseCount() > count, prior);
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.flush());
        if (source === 'start')
          await page.evaluate((value) => window.ogmEmscriptenFixtureHost.input(value, false), held);
      },
      async blur() {
        held = false;
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.input(false, false, true));
      },
      resume: () => page.evaluate(() => window.ogmEmscriptenFixtureHost.resume()),
      setVolume: (volume, mute) =>
        page.evaluate(([v, m]) => window.ogmEmscriptenFixtureHost.setVolume(v, m), [volume, mute] as const),
      async dispose() {
        disposed = true;
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.dispose());
      },
      async close() {
        try {
          expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.violations())).toEqual([]);
          expect(external).toEqual([]);
          expect(errors).toEqual([]);
        } finally {
          await page.close();
        }
      },
      save: {
        restore,
        capture,
        async reopen(value) {
          await open();
          expect(await restore(value)).toBe(true);
          await release();
          await advance(1);
          expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.read())).toEqual({
            bytes: value.bytes,
            payload,
            opaque: true,
          });
          return capture();
        },
      },
      stage: { rejectInvalidInput },
    };
  },
});

test('checkpoints a runtime write within one second and restores it before main', async () => {
  const { page, external, errors } = await openPage();
  try {
    expect(await page.evaluate((value) => window.ogmEmscriptenFixtureHost.restore(value), sample)).toBe(true);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1));
    const first = await page.evaluate(() => window.ogmEmscriptenFixtureHost.read());
    expect(first).toEqual({ bytes: sample.bytes, payload, opaque: true });
    const observed = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
    expect(observed.xhrAttempts).toBe(0);
    expect(observed.fixtureVersion).toBe(2);
    const started = performance.now();
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.writeSave([64, 15, 8]));
    const checkpoint = await page.evaluate(() => window.ogmEmscriptenFixtureHost.checkpoint());
    expect(performance.now() - started).toBeLessThan(1000);
    expect(checkpoint).toEqual({ ...sample, bytes: [64, 15, 8] });
    await page.evaluate(({ url, save }) => window.ogmEmscriptenFixtureHost.open(url, save), {
      url: bootstrap!.url,
      save,
    });
    expect(await page.evaluate((value) => window.ogmEmscriptenFixtureHost.restore(value), checkpoint)).toBe(true);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1));
    expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.read())).toEqual({
      bytes: checkpoint.bytes,
      payload,
      opaque: true,
    });
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.violations())).toEqual([]);
  } finally {
    await page.close();
  }
});

test('keeps the running main loop and audio suspended for two seconds and resets time on resume', async () => {
  const { page, external, errors } = await openPage();
  try {
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1));
    await page.waitForFunction(async () => (await window.ogmEmscriptenFixtureHost.observe()).realTicks > 1);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.escape());
    await page.waitForFunction(() => window.ogmEmscriptenFixtureHost.pauseCount() > 0);
    const before = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
    await page.waitForTimeout(2000);
    const after = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
    expect(after.realTicks).toBe(before.realTicks);
    expect(after.audioState).toBe('suspended');
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.resume());
    const resumed = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
    expect(resumed.resets).toBeGreaterThan(before.resets);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test('does not deliver trusted physical keys to the private game input target', async () => {
  const { page, external, errors } = await openPage();
  try {
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1));
    const before = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
    expect(before.gamepads).toBe(0);
    await page.locator('iframe').focus();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.ogmEmscriptenFixtureHost.physicalKeys() > 0);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.flush());
    const after = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
    expect(after.nativeInputs).toBe(0);
    expect(after.inputDowns).toBe(before.inputDowns);
    expect(after.held).toBe(false);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.dispose());
    expect((await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).gamepads).toBe(1);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
