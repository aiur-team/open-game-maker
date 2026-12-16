import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from '../../../services/games-host/src/audio-output.js';
import type { EmscriptenPrebuiltConfigV1 } from '../../sdk/src/shim-emscripten/config.js';
import { stageLove } from '../../sdk/src/shim-emscripten/love/stage.js';
import { launch } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { bundleFixture, serveBootstrap } from './shim-frame-fixture.js';

interface LoveFixtureHost {
  open(url: string, save: NonNullable<EmscriptenPrebuiltConfigV1['save']>): Promise<void>;
  releaseStartup(): Promise<void>;
  input(held: boolean): Promise<void>;
  observe(): Promise<{
    proof: string;
    inputDowns: number;
    gamepads: number;
    focus: string;
    quit: boolean;
    touches: string[];
  }>;
  touch(contacts: { kind: 'start' | 'move' | 'end'; id: number; position: { x: number; y: number } }[]): Promise<void>;
  externalRequests(): { t: string; payload: unknown }[];
  physicalKeys(): number;
  escape(): Promise<void>;
  flush(): Promise<void>;
  resume(): Promise<void>;
  dispose(): Promise<void>;
  violations(): unknown[];
}
declare global {
  interface Window {
    ogmEmscriptenFixtureHost: LoveFixtureHost;
  }
}

const fixture = fileURLToPath(new URL('../fixtures/shims/love/', import.meta.url));
const existingHost = fileURLToPath(new URL('../fixtures/shims/emscripten-prebuilt/host.mjs', import.meta.url));
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const revision = '1234567890abcdef1234567890abcdef12345678';
const main = `
function love.load()
  local data, message = love.filesystem.read('missing.txt')
  local loader, loadMessage = love.filesystem.load('missing.lua')
  local triangles = love.math.triangulate({0, 0, 0, 0, 0, 0})
  local square = love.math.triangulate({0, 0, 10, 0, 10, 10, 0, 10})
  local concave = love.math.triangulate(0, 0, 10, 0, 10, 10, 5, 5, 0, 10)
  local thread = love.thread.newThread('missing-thread.lua')
  thread:start()
  local channel = love.thread.getChannel('fixture')
  channel:push('hello')
  local ok = data == nil and type(message) == 'string' and loader == nil and type(loadMessage) == 'string'
    and #triangles == 0 and #square == 2 and #concave == 3 and thread:isRunning() == false
    and channel:pop() == 'hello'
  love.filesystem.write('proof.txt', ok and 'pass' or 'fail')
  love.system.openURL('fixture:proof:' .. (ok and 'pass' or 'fail'))
  love.system.openURL('https://example.org/help')
  love.keyboard.setTextInput(true, 10, 20, 200, 40)
end
function love.keypressed(key) if key == 'space' then love.system.openURL('fixture:key') end end
function love.touchpressed() love.system.openURL('fixture:touch:start') end
function love.touchmoved() love.system.openURL('fixture:touch:move') end
function love.touchreleased() love.system.openURL('fixture:touch:end') end
function love.focus(value) love.system.openURL('fixture:focus:' .. tostring(value)) end
function love.quit() love.system.openURL('fixture:quit') end
function love.draw()
  love.graphics.setColor(1, 0, 0)
  love.graphics.rectangle('fill', 0, 0, 32, 32)
end
`;
const conf = `function love.conf(t) t.identity='upstream'; t.window.width=320; t.window.height=180 end\n`;
let browser: Browser | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let bootstrap: Awaited<ReturnType<typeof serveBootstrap>> | undefined;
let work: string;
let config: EmscriptenPrebuiltConfigV1;

async function prepareFixture() {
  work = await mkdtemp(join(tmpdir(), 'ogm-love-frame-'));
  const host = join(work, 'host');
  const assets = join(host, 'assets');
  await mkdir(join(work, 'game'));
  await mkdir(assets, { recursive: true });
  await writeFile(join(work, 'game/main.lua'), main);
  await writeFile(join(work, 'game/conf.lua'), conf);
  const cwd = process.cwd();
  try {
    process.chdir(work);
    const staged = await stageLove(
      {
        version: 1,
        sourceRevision: revision,
        gameDir: 'game',
        identity: 'fixture',
        saveFiles: ['proof.txt'],
        keys: { jump: { code: 'Space', key: ' ', keyCode: 32 } },
        canvasId: 'game',
        viewport: { width: 320, height: 180 },
        mount: 'runtime/love',
        publicDir: 'host/assets',
      },
      {
        upstreamVersion: revision,
        inputs: [
          { path: 'game/main.lua', sha256: sha256(main) },
          { path: 'game/conf.lua', sha256: sha256(conf) },
        ],
      },
    );
    config = staged.config;
  } finally {
    process.chdir(cwd);
  }
  await Promise.all([
    writeFile(join(assets, 'configuration.json'), JSON.stringify(config)),
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${AUDIO_OUTPUT_FILE}"></script><canvas id="game"></canvas><script type="module" src="entry.mjs"></script>`,
    ),
    writeFile(join(assets, AUDIO_OUTPUT_FILE), AUDIO_OUTPUT),
    writeFile(join(host, 'index.html'), '<script type="module" src="host.mjs"></script>'),
    bundleFixture(join(fixture, 'entry.mjs'), join(assets, 'entry.mjs')),
    bundleFixture(existingHost, join(host, 'host.mjs')),
  ]);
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
    save: config.save!,
  });
  return { page, external, errors };
}

test('boots the pinned LÖVE runtime in the real sandbox and isolates native input', async () => {
  const { page, external, errors } = await openPage();
  try {
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.releaseStartup());
    await expect
      .poll(async () => (await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).proof, {
        timeout: 20000,
      })
      .toBe('pass');
    await expect
      .poll(() => page.evaluate(() => window.ogmEmscriptenFixtureHost.externalRequests()))
      .toMatchObject([
        { t: 'host.external.openURL', payload: { url: 'https://example.org/help' } },
        {
          t: 'host.external.textInput',
          payload: {
            enabled: true,
            rect: { x: 10, y: 20, width: 200, height: 40 },
            options: { kind: 'name', maxLength: 16 },
          },
        },
      ]);
    expect((await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).gamepads).toBe(0);
    await page.locator('iframe').focus();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.ogmEmscriptenFixtureHost.physicalKeys() > 0);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.flush());
    expect((await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).inputDowns).toBe(0);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.input(true));
    await expect
      .poll(async () => (await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).inputDowns, {
        timeout: 10000,
      })
      .toBe(1);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.input(false));
    const contacts = [
      { kind: 'start' as const, id: 11, position: { x: 0.2, y: 0.2 } },
      { kind: 'start' as const, id: 12, position: { x: 0.8, y: 0.8 } },
      { kind: 'move' as const, id: 11, position: { x: 0.4, y: 0.3 } },
      { kind: 'move' as const, id: 12, position: { x: 0.6, y: 0.7 } },
      { kind: 'end' as const, id: 11, position: { x: 0.4, y: 0.3 } },
      { kind: 'end' as const, id: 12, position: { x: 0.6, y: 0.7 } },
    ];
    await page.evaluate((value) => window.ogmEmscriptenFixtureHost.touch(value), contacts);
    await expect
      .poll(async () => (await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).touches, {
        timeout: 10000,
      })
      .toEqual(['start', 'start', 'move', 'move', 'end', 'end']);
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.escape());
    await expect
      .poll(async () => (await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).focus)
      .toBe('false');
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.resume());
    await expect
      .poll(async () => (await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).focus)
      .toBe('true');
    await page.evaluate(() => window.ogmEmscriptenFixtureHost.dispose());
    expect((await page.evaluate(() => window.ogmEmscriptenFixtureHost.observe())).quit).toBe(true);
    expect(await page.evaluate(() => window.ogmEmscriptenFixtureHost.violations())).toEqual([]);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
