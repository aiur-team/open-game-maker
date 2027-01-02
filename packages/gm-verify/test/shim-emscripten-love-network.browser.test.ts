import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import { webkit, type Browser, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../../services/games-host/src/frame-observer.js';
import { stageLove } from '../../sdk/src/shim-emscripten/love/stage.js';
import { launch, launchWebkit } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { bundleFixture } from './shim-frame-fixture.js';

/** The page with three players in one room (fixtures/shims/love/network/host.mjs). */
type LoveRoom = {
  room: { refused: number; passed: number; bytes: number };
  errors: string[];
  lose(seat?: number): void;
  press(seat: number, id: string): void;
  connect(seat: number, connected: boolean): void;
  start(): void;
};

const fixtures = fileURLToPath(new URL('../fixtures/shims/love/', import.meta.url));
const revision = '1234567890abcdef1234567890abcdef12345678';
let hostServer: Awaited<ReturnType<typeof serveStatic>>;
let gameServer: Awaited<ReturnType<typeof serveStatic>>;
let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-love-network-'));
  const host = join(work, 'host');
  const assets = join(work, 'assets');
  await Promise.all([mkdir(host), mkdir(assets), mkdir(join(work, 'game'))]);
  const main = await readFile(join(fixtures, 'network/main.lua'));
  await Promise.all([
    writeFile(join(work, 'game/main.lua'), main),
    writeFile(join(assets, FRAME_OBSERVER_FILE), FRAME_OBSERVER),
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${FRAME_OBSERVER_FILE}"></script><canvas id="game"></canvas><script type="module" src="./game.js"></script>`,
    ),
    writeFile(
      join(host, 'index.html'),
      '<!doctype html><style>div { width: 320px; height: 180px }</style><body><script type="module" src="./host.js"></script>',
    ),
    bundleFixture(join(fixtures, 'design/game.mjs'), join(assets, 'game.js')),
    bundleFixture(join(fixtures, 'network/host.mjs'), join(host, 'host.js')),
  ]);
  const cwd = process.cwd();
  try {
    process.chdir(work);
    const { config } = await stageLove(
      {
        ...{ version: 1, sourceRevision: revision, gameDir: 'game', identity: 'fixture', saveFiles: [], keys: {} },
        ...{ canvasId: 'game', viewport: { width: 320, height: 180 }, mount: 'runtime/love', publicDir: 'assets' },
      },
      {
        upstreamVersion: revision,
        inputs: [{ path: 'game/main.lua', sha256: createHash('sha256').update(main).digest('hex') }],
      },
    );
    await writeFile(join(assets, 'network.json'), JSON.stringify({ config }));
  } finally {
    process.chdir(cwd);
  }
  [hostServer, gameServer] = await Promise.all([serveStatic(host), serveStatic(assets, { game: true })]);
});

afterAll(async () => {
  await Promise.all([hostServer?.close(), gameServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

async function open(browser: Browser) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 320, height: 560 } });
  const said: string[] = [];
  page.on('console', (message) => said.push(message.text()));
  await page.goto(`${hostServer.url}?games=${new URL(gameServer.url).origin}`);
  await page.waitForFunction(() => document.querySelectorAll('[data-drawn]').length === 3, undefined, {
    timeout: 90_000,
  });
  const frames = await Promise.all(
    (await page.locator('iframe').elementHandles()).map((element) => element.contentFrame() as Promise<Frame>),
  );
  const log = (seat: number) => frames[seat]!.evaluate(() => (globalThis as unknown as { loveLog: string[] }).loveLog);
  /** Waits until a player's game wrote `line` for the `times`-th time. */
  const sees = (seat: number, line: string, times = 1) =>
    expect
      .poll(async () => (await log(seat)).filter((entry) => entry === line).length, {
        timeout: 30_000,
        message: `player ${seat}: ${line}`,
      })
      .toBeGreaterThanOrEqual(times);
  return { page, said, log, sees };
}

const room = (page: Page) =>
  page.evaluate(() => {
    const { room, errors } = (globalThis as unknown as { loveRoom: LoveRoom }).loveRoom;
    return { ...room, errors };
  });
const press = (page: Page, seat: number, id: string) =>
  page.evaluate(([to, what]) => (globalThis as unknown as { loveRoom: LoveRoom }).loveRoom.press(to, what), [
    seat,
    id,
  ] as const);
const connect = (page: Page, seat: number, on: boolean) =>
  page.evaluate(([who, here]) => (globalThis as unknown as { loveRoom: LoveRoom }).loveRoom.connect(who, here), [
    seat,
    on,
  ] as const);

function networkTests(browser: () => Browser) {
  test('a desktop game with enet and UDP plays in a room, unchanged', async () => {
    const { page, said, log, sees } = await open(browser());
    try {
      // The rest of LuaSocket stays the engine's own. One port is for one socket.
      await sees(0, 'engine|function|number|1.3.17');
      await sees(0, 'bind|1|nil');
      for (const seat of [0, 1, 2]) await connect(page, seat, true);

      // Only the first hosts, so the players cannot split over two servers.
      await press(page, 1, 'net.host');
      await sees(1, 'host|false|enet: only the first player of the room can host');
      await press(page, 0, 'net.host');
      await sees(0, 'host|true|');
      await sees(0, 'twice|nil');
      for (const seat of [1, 2]) await sees(seat, 'found|10.0.0.1|22123');
      for (const seat of [1, 2]) await sees(seat, 'probe|back hello|10.0.0.1');

      // The host's own client is a player like the others. Everything arrives whole, in order, under the room's limit.
      for (const seat of [0, 1, 2]) await press(page, seat, 'net.join');
      for (const seat of [0, 1, 2]) {
        await sees(seat, 'client|connect|10.0.0.1:22122|connected');
        await sees(seat, 'client|big|80000|true');
        await sees(seat, 'client|counted|true');
        await sees(seat, 'client|moves');
      }
      await sees(0, 'server|connect|10.0.0.2:22122|42');
      expect(await room(page)).toMatchObject({ refused: 0, errors: [] });

      // Leaving, being thrown out and losing the connection: each side hears it once.
      await press(page, 1, 'net.leave');
      await sees(0, 'server|disconnect|10.0.0.2:22122|3');
      await sees(1, 'client|disconnect|0|disconnected');
      await press(page, 2, 'net.kick');
      await sees(2, 'client|disconnect|7|disconnected');
      await sees(2, 'client|big|80000|true', 6);
      await press(page, 2, 'net.join');
      await sees(0, 'server|connect|10.0.0.3:22122|42', 2);
      await connect(page, 2, false);
      await sees(0, 'server|disconnect|10.0.0.3:22122|0');

      // A lost message would leave a hole in what the game relies on, so both hear that the talk is over.
      await press(page, 1, 'net.join');
      await sees(1, 'client|counted|true', 2);
      await page.evaluate(() => (globalThis as unknown as { loveRoom: LoveRoom }).loveRoom.lose(1));
      await press(page, 1, 'net.kick');
      await page.waitForTimeout(500);
      await page.evaluate(() => (globalThis as unknown as { loveRoom: LoveRoom }).loveRoom.lose());
      await sees(1, 'client|disconnect|0|disconnected', 2);
      await sees(0, 'server|disconnect|10.0.0.2:22122|0');

      // The match begins: what was on its way is gone, and the next talk works in it.
      await press(page, 1, 'net.join');
      await sees(1, 'client|connect|10.0.0.1:22122|connected', 3);
      await page.evaluate(() => (globalThis as unknown as { loveRoom: LoveRoom }).loveRoom.start());
      await sees(1, 'client|disconnect|0|disconnected', 3);
      await press(page, 1, 'net.join');
      await sees(1, 'client|counted|true', 3);

      for (const seat of [0, 1, 2])
        expect((await log(seat)).filter((line) => /backwards|order/.test(line))).toEqual([]);
      expect(said.filter((line) => /OGM:|rror/.test(line))).toEqual([]);
    } finally {
      await page.close();
    }
  }, 180_000);

  test('without a room the game still plays with a server of its own on the same device', async () => {
    const { page, sees } = await open(browser());
    try {
      await press(page, 0, 'net.host');
      await sees(0, 'host|true|');
      await press(page, 0, 'net.join');
      await sees(0, 'client|connect|127.0.0.1:22122|connected');
      await sees(0, 'client|counted|true');
      // Nobody hosts here. The game is not left waiting.
      await press(page, 1, 'net.join');
      await sees(1, 'client|disconnect|0|disconnected');
      expect((await room(page)).passed).toBe(0);
    } finally {
      await page.close();
    }
  }, 180_000);
}

function register(name: string, start: () => Promise<Browser>, available = true) {
  describe.skipIf(!available)(name, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await start();
    });
    afterAll(async () => {
      await browser?.close();
    });
    networkTests(() => browser);
  });
}

register('Chromium', () => {
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  return launch(env.GM_VERIFY_SOFTWARE_GL === true);
});
register('WebKit', launchWebkit, existsSync(webkit.executablePath()));
