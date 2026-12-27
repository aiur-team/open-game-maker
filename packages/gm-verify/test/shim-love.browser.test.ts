import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import type { Viewport } from '@ogm/contracts';
import { webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from '../../../services/games-host/src/audio-output.js';
import type { EmscriptenPrebuiltConfigV1 } from '../../sdk/src/shim-emscripten/config.js';
import { stageLove, type LoveConfigV1 } from '../../sdk/src/shim-emscripten/love/stage.js';
import { launch, launchWebkit } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { registerShimConformance, type ShimObservation, type ShimSaveSample } from '../src/shims/conformance.js';
import { bundleFixture, serveBootstrap } from './shim-frame-fixture.js';

interface LoveConformanceHost {
  open(url: string, save: NonNullable<EmscriptenPrebuiltConfigV1['save']>, viewport: Viewport): Promise<void>;
  observe(): Promise<
    ShimObservation & {
      gamepads: number;
      checkpoint: string;
      audioState: AudioContextState;
      resumeSamples: number;
      resumeDeltaMicros: number;
      resumeElapsedMicros: number;
    }
  >;
  releaseStartup(): Promise<void>;
  input(held: boolean, start?: boolean, cancelPending?: boolean, action?: string): Promise<void>;
  advance(ticks: number, disposed?: boolean, readySignal?: string): Promise<void>;
  escape(): Promise<void>;
  pauseCount(): number;
  flush(): Promise<void>;
  resume(): Promise<void>;
  setVolume(volume: number, mute: boolean): Promise<void>;
  dispose(): Promise<void>;
  restore(save: ShimSaveSample): Promise<boolean>;
  capture(): Promise<ShimSaveSample>;
  physicalKeys(): number;
  violations(): unknown[];
}

// Other browser suites use the same shared host with different game probes.
declare global {
  interface Window {
    ogmEmscriptenFixtureHost: LoveConformanceHost;
  }
}

const fixture = fileURLToPath(new URL('../fixtures/shims/love/conformance/', import.meta.url));
const hostEntry = fileURLToPath(new URL('../fixtures/shims/emscripten-prebuilt/host.mjs', import.meta.url));
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const sample: ShimSaveSample = { format: 1, slot: 'ogm-fixture', bytes: [49, 50, 51, 10] };
let work: string;
let hostServer: Awaited<ReturnType<typeof serveStatic>>;
let bootstrap: Awaited<ReturnType<typeof serveBootstrap>>;
let config: EmscriptenPrebuiltConfigV1;
let love: LoveConfigV1;
let inputs: { path: string; sha256: string }[];

async function stage(value: LoveConfigV1, pins = inputs) {
  const cwd = process.cwd();
  try {
    process.chdir(work);
    return await stageLove(value, { upstreamVersion: value.sourceRevision, inputs: pins });
  } finally {
    process.chdir(cwd);
  }
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-love-conformance-'));
  const host = join(work, 'host');
  const assets = join(host, 'assets');
  await mkdir(join(work, 'game'));
  await mkdir(assets, { recursive: true });
  const lua = await Promise.all(
    ['main.lua', 'conf.lua'].map(async (name) => {
      const bytes = await readFile(join(fixture, name));
      const path = `game/${name}`;
      await writeFile(join(work, path), bytes);
      return { path, sha256: sha256(bytes) };
    }),
  );
  inputs = lua;
  love = {
    version: 1,
    sourceRevision: createHash('sha1').update(JSON.stringify(inputs)).digest('hex'),
    gameDir: 'game',
    identity: sample.slot,
    saveFiles: ['checkpoint.dat'],
    keys: { confirm: { code: 'Space', key: ' ', keyCode: 32 } },
    canvasId: 'game',
    viewport: { width: 320, height: 180 },
    mount: 'runtime/love',
    publicDir: 'host/assets',
  };
  config = (await stage(love)).config;
  await Promise.all([
    writeFile(join(assets, 'configuration.json'), JSON.stringify(config)),
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${AUDIO_OUTPUT_FILE}"></script><canvas id="game"></canvas><script type="module" src="entry.mjs"></script>`,
    ),
    writeFile(join(assets, AUDIO_OUTPUT_FILE), AUDIO_OUTPUT),
    writeFile(join(host, 'index.html'), '<script type="module" src="host.mjs"></script>'),
    bundleFixture(join(fixture, 'entry.mjs'), join(assets, 'entry.mjs')),
    bundleFixture(hostEntry, join(host, 'host.mjs')),
  ]);
  hostServer = await serveStatic(host);
  bootstrap = await serveBootstrap(new URL(hostServer.url).origin);
});

afterAll(async () => {
  await Promise.all([bootstrap?.close(), hostServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

async function rejectInvalidInput() {
  const mount = 'runtime/rejected';
  const pins = inputs.map((pin) => ({ ...pin, sha256: '0'.repeat(64) }));
  await expect(stage({ ...love, mount }, pins)).rejects.toThrow('LÖVE input digest differs');
  const outputs = await readdir(join(work, love.publicDir, mount)).catch(() => []);
  return { rejected: true, outputs: outputs.length };
}

async function openFrame(page: Page) {
  await page.evaluate(
    ({ url, save }) =>
      window.ogmEmscriptenFixtureHost.open(url, save, {
        w: 320,
        h: 180,
        dpr: 1,
        orientation: 'landscape',
        safe: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
    {
      url: bootstrap.url,
      save: config.save!,
    },
  );
}

async function openPage(browser: Browser) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const external: string[] = [];
  const errors: string[] = [];
  const allowed = new Set([new URL(hostServer.url).origin, bootstrap.origin]);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text());
  });
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    // WebKit intercepts the opaque frame's browser-local module and classic-script blobs.
    if (url.startsWith('blob:') || allowed.has(new URL(url).origin)) await route.continue();
    else {
      external.push(url);
      await route.abort();
    }
  });
  try {
    await page.goto(hostServer.url);
    await page.waitForFunction(() => typeof window.ogmEmscriptenFixtureHost === 'object');
    await page.mouse.click(1, 1);
    await openFrame(page);
    return { page, external, errors };
  } catch (error) {
    await page.close();
    throw error;
  }
}

async function exerciseNativeReaders(page: Page) {
  const before = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
  expect(before.gamepads).toBe(0);
  await page.locator('iframe').focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.ogmEmscriptenFixtureHost.physicalKeys() > 0);
  await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1, false, 'scheduler-ready'));
  const after = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
  expect(after.inputDowns).toBe(before.inputDowns);
  expect(after.nativeInputs).toBe(0);
}

async function waitForAudioState(page: Page, state: AudioContextState) {
  await page.waitForFunction(
    async (expected) => (await window.ogmEmscriptenFixtureHost.observe()).audioState === expected,
    state,
    { timeout: 5000 },
  );
}

async function verifyNativeResume(page: Page, previousSamples: number) {
  const resumed = await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
  expect(resumed.resumeSamples).toBe(previousSamples + 1);
  // The native timer must exclude paused time. Measure the actual elapsed
  // time since love.focus(true), including any scheduling delay on this host.
  expect(resumed.resumeDeltaMicros).toBeLessThanOrEqual(resumed.resumeElapsedMicros + 50000);
}

async function openSession(browser: Browser) {
  const { page, external, errors } = await openPage(browser);
  let held = false;
  let disposed = false;
  let checkedNative = false;
  let pendingResume: number | undefined;
  const observe = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.observe());
  async function advance(ticks: number) {
    await page.evaluate(
      ({ ticks, disposed }) => window.ogmEmscriptenFixtureHost.advance(ticks, disposed, 'scheduler-ready'),
      {
        ticks,
        disposed,
      },
    );
    if (pendingResume !== undefined && ticks > 0) {
      await verifyNativeResume(page, pendingResume);
      pendingResume = undefined;
    }
  }
  const releaseStartup = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
  const restore = (saved: ShimSaveSample) =>
    page.evaluate((saved) => window.ogmEmscriptenFixtureHost.restore(saved), saved);
  const capture = () => page.evaluate(() => window.ogmEmscriptenFixtureHost.capture());
  const input = (value: boolean, start = false, cancelPending = false) =>
    page.evaluate(
      ({ value, start, cancelPending }) =>
        window.ogmEmscriptenFixtureHost.input(value, start, cancelPending, 'confirm'),
      { value, start, cancelPending },
    );
  return {
    observe,
    advance,
    releaseStartup,
    async press(value: boolean) {
      if (!checkedNative) {
        await exerciseNativeReaders(page);
        checkedNative = true;
      }
      held = value;
      await input(value);
    },
    async pause(source: 'escape' | 'start') {
      const prior = await page.evaluate(() => window.ogmEmscriptenFixtureHost.pauseCount());
      if (source === 'escape') await page.evaluate(() => window.ogmEmscriptenFixtureHost.escape());
      else await input(held, true);
      await page.waitForFunction((prior) => window.ogmEmscriptenFixtureHost.pauseCount() > prior, prior);
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.flush());
      if (source === 'start') await input(held);
      await waitForAudioState(page, 'suspended');
    },
    async blur() {
      held = false;
      await input(false, false, true);
    },
    async resume() {
      pendingResume = (await observe()).resumeSamples;
      await page.evaluate(() => window.ogmEmscriptenFixtureHost.resume());
      await waitForAudioState(page, 'running');
    },
    setVolume: (volume: number, mute: boolean) =>
      page.evaluate(({ volume, mute }) => window.ogmEmscriptenFixtureHost.setVolume(volume, mute), { volume, mute }),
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
      async reopen(saved: ShimSaveSample) {
        await openFrame(page);
        expect(await restore(saved)).toBe(true);
        await releaseStartup();
        await advance(1);
        expect((await observe()).checkpoint).toBe(Buffer.from(saved.bytes).toString());
        return capture();
      },
    },
    stage: { rejectInvalidInput },
  };
}

function registerBrowser(name: string, start: () => Promise<Browser>, available = true) {
  describe.skipIf(!available)(name, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await start();
    });
    afterAll(async () => {
      await browser?.close();
    });
    test('changes a local two game functions share with debug.setupvalue', async () => {
      const { page } = await openPage(browser);
      try {
        const printed = page.waitForEvent('console', (message) => message.text().startsWith('ogm-upvalue:'));
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
        await page.evaluate(() => window.ogmEmscriptenFixtureHost.advance(1, false, 'scheduler-ready'));
        expect((await printed).text()).toBe('ogm-upvalue:7:14');
      } finally {
        await page.close();
      }
    });
    registerShimConformance(test, {
      name: 'pinned LÖVE runtime',
      saved: sample,
      stages: true,
      open: () => openSession(browser),
    });
  });
}

registerBrowser('Chromium', () => {
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  return launch(env.GM_VERIFY_SOFTWARE_GL === true, false, true, ['--autoplay-policy=no-user-gesture-required']);
});
// CI currently installs Chromium only. Run the same cases automatically wherever WebKit is installed.
registerBrowser('WebKit', launchWebkit, existsSync(webkit.executablePath()));
