import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from '../../../services/games-host/src/audio-output.js';
import { stageLove } from '../../sdk/src/shim-emscripten/love/stage.js';
import { launch } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { bundleFixture, serveBootstrap } from './shim-frame-fixture.js';

/** The part of the fixture host this test uses. */
type VolumeHost = {
  open(url: string, save: unknown): Promise<void>;
  releaseStartup(): Promise<void>;
  setVolume(effects: number, mute: boolean, music?: number): Promise<void>;
  audioRms(): number;
};
const fixtureHost = 'ogmEmscriptenFixtureHost';
const fixtures = fileURLToPath(new URL('../fixtures/shims/', import.meta.url));
const revision = '1234567890abcdef1234567890abcdef12345678';
/* Loud music from a file and an effect half as loud, both all the time. The game sets a volume of its own on each. */
const main = `
function love.load()
  local samples = {}
  for i = 0, 22049 do samples[i + 1] = love.data.pack('string', '<i2', math.floor(16000 * math.sin(i * math.pi / 25))) end
  local data = table.concat(samples)
  love.filesystem.write('music.wav', 'RIFF' .. love.data.pack('string', '<I4', 36 + #data) .. 'WAVEfmt '
    .. love.data.pack('string', '<I4I2I2I4I4I2I2', 16, 1, 1, 22050, 44100, 2, 16)
    .. 'data' .. love.data.pack('string', '<I4', #data) .. data)
  local music = love.audio.newSource('music.wav', 'stream')
  local tone = love.sound.newSoundData(4410, 44100, 16, 1)
  for i = 0, 4409 do tone:setSample(i, 0.5 * math.sin(i * math.pi / 9)) end
  local effect = love.audio.newSource(tone)
  for source, volume in pairs({ [music] = 0.8, [effect] = 0.4 }) do
    source:setLooping(true)
    source:setVolume(volume)
    source:play()
  end
  love.filesystem.write('proof.txt', 'pass')
end
function love.draw() love.graphics.rectangle('fill', 0, 0, 32, 32) end
`;
const conf = 'function love.conf(t) t.window.width=320; t.window.height=180 end\n';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
let browser: Browser | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let bootstrap: Awaited<ReturnType<typeof serveBootstrap>> | undefined;
let work: string;
let save: unknown;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-love-volumes-'));
  const host = join(work, 'host');
  const assets = join(host, 'assets');
  await mkdir(join(work, 'game'));
  await mkdir(assets, { recursive: true });
  await writeFile(join(work, 'game/main.lua'), main);
  await writeFile(join(work, 'game/conf.lua'), conf);
  const cwd = process.cwd();
  try {
    process.chdir(work);
    const { config } = await stageLove(
      {
        version: 1,
        sourceRevision: revision,
        gameDir: 'game',
        identity: 'fixture',
        saveFiles: ['proof.txt'],
        keys: {},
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
    save = config.save;
    await writeFile(join(assets, 'configuration.json'), JSON.stringify(config));
  } finally {
    process.chdir(cwd);
  }
  await Promise.all([
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${AUDIO_OUTPUT_FILE}"></script><canvas id="game"></canvas><script type="module" src="entry.mjs"></script>`,
    ),
    writeFile(join(assets, AUDIO_OUTPUT_FILE), AUDIO_OUTPUT),
    writeFile(join(host, 'index.html'), '<script type="module" src="host.mjs"></script>'),
    bundleFixture(join(fixtures, 'love/entry.mjs'), join(assets, 'entry.mjs')),
    bundleFixture(join(fixtures, 'emscripten-prebuilt/host.mjs'), join(host, 'host.mjs')),
  ]);
  hostServer = await serveStatic(host);
  bootstrap = await serveBootstrap(new URL(hostServer.url).origin);
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  browser = await launch(env.GM_VERIFY_SOFTWARE_GL === true, false, true, [
    '--autoplay-policy=no-user-gesture-required',
  ]);
});
afterAll(async () => {
  await Promise.all([browser?.close(), bootstrap?.close(), hostServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

test('the music level moves only the music, and the effects level only the effects', async () => {
  const page = await browser!.newPage({ serviceWorkers: 'block' });
  const call = <T>(name: keyof VolumeHost, ...args: unknown[]) =>
    page.evaluate(
      ([host, name, args]) =>
        (Reflect.get(window, host) as Record<string, (...values: unknown[]) => unknown>)[name]!(...args),
      [fixtureHost, name, args] as const,
    ) as Promise<T>;
  /** The loudest of some readings, once the change has settled. */
  const heard = async (music: number, effects: number, mute = false) => {
    await call('setVolume', effects, mute, music);
    await page.waitForTimeout(700);
    let loudest = 0;
    for (let i = 0; i < 6; i++) {
      loudest = Math.max(loudest, await call<number>('audioRms'));
      await page.waitForTimeout(50);
    }
    return loudest;
  };
  try {
    await page.goto(hostServer!.url);
    await page.waitForFunction((host) => typeof Reflect.get(window, host) === 'object', fixtureHost);
    await call('open', bootstrap!.url, save);
    await call('releaseStartup');
    await expect.poll(() => call<number>('audioRms'), { timeout: 20_000 }).toBeGreaterThan(0.05);

    const music = await heard(1, 0);
    const effects = await heard(0, 1);
    expect(effects).toBeGreaterThan(0.02);
    expect(music).toBeGreaterThan(effects * 1.3);
    expect(await heard(0.5, 0)).toBeCloseTo(music / 2, 1);
    expect(await heard(0, 0)).toBeLessThan(0.001);
    expect(await heard(1, 1, true)).toBeLessThan(0.001);
    expect(await heard(1, 1)).toBeGreaterThan(music);
  } finally {
    await page.close();
  }
});
