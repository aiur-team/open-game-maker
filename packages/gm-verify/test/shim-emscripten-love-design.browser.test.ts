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

declare global {
  interface Window {
    loveDesignHost: {
      seen: { drawn: boolean; applied: string[]; errors: string[]; net: [string, Record<string, unknown>][] };
      room(t: string, payload: object): void;
      apply(globals: Record<string, unknown>): void;
      action(id: string): void;
      pause(): void;
      resume(): void;
    };
  }
}

const fixture = fileURLToPath(new URL('../fixtures/shims/love/design/', import.meta.url));
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const hex = (value: string) => Buffer.from(value).toString('hex');
const games = { design: 'main.lua', quiet: 'quiet.lua', online: 'online.lua' };
type Game = keyof typeof games;

let hostServer: Awaited<ReturnType<typeof serveStatic>>;
let gameServer: Awaited<ReturnType<typeof serveStatic>>;
let work: string;

async function stage(name: Game) {
  const main = await readFile(join(fixture, games[name]), 'utf8');
  await mkdir(join(work, name));
  await writeFile(join(work, name, 'main.lua'), main);
  const cwd = process.cwd();
  try {
    process.chdir(work);
    const { config } = await stageLove(
      {
        version: 1,
        sourceRevision: '1234567890abcdef1234567890abcdef12345678',
        gameDir: name,
        identity: 'fixture',
        saveFiles: [],
        keys: {},
        canvasId: 'game',
        viewport: { width: 320, height: 180 },
        mount: `runtime/${name}`,
        publicDir: 'assets',
      },
      {
        upstreamVersion: '1234567890abcdef1234567890abcdef12345678',
        inputs: [{ path: `${name}/main.lua`, sha256: sha256(main) }],
      },
    );
    await writeFile(join(work, 'assets', `${name}.json`), JSON.stringify({ config }));
    expect(await readFile(join(name, 'main.lua'), 'utf8')).toBe(main);
  } finally {
    process.chdir(cwd);
  }
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-love-design-'));
  const host = join(work, 'host');
  const assets = join(work, 'assets');
  await Promise.all([mkdir(host), mkdir(assets)]);
  await Promise.all([
    writeFile(join(assets, FRAME_OBSERVER_FILE), FRAME_OBSERVER),
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${FRAME_OBSERVER_FILE}"></script><canvas id="game"></canvas><script type="module" src="./game.js"></script>`,
    ),
    writeFile(
      join(host, 'index.html'),
      `<!doctype html><style>html, body, #game { height: 100%; margin: 0; overflow: hidden }</style>
      <div id="game"></div><script type="module" src="./host.js"></script>`,
    ),
    bundleFixture(join(fixture, 'game.mjs'), join(assets, 'game.js')),
    bundleFixture(join(fixture, 'host.mjs'), join(host, 'host.js')),
  ]);
  for (const name of Object.keys(games) as Game[]) await stage(name);
  [hostServer, gameServer] = await Promise.all([serveStatic(host), serveStatic(assets, { game: true })]);
});

afterAll(async () => {
  await Promise.all([hostServer?.close(), gameServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

interface Session {
  page: Page;
  frame: Frame;
  console: string[];
  log(): Promise<string[]>;
  sees(line: string | RegExp): Promise<void>;
}

async function open(browser: Browser, name: Game, mode: 'play' | 'edit', initial?: object): Promise<Session> {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 320, height: 180 } });
  const messages: string[] = [];
  page.on('console', (message) => messages.push(message.text()));
  const query = new URLSearchParams({ games: new URL(gameServer.url).origin, fixture: name, mode });
  if (initial) query.set('initial', JSON.stringify(initial));
  await page.goto(`${hostServer.url}?${query}`);
  await page.waitForFunction(() => window.loveDesignHost?.seen.drawn, undefined, { timeout: 60_000 });
  const frame = page.frames().find((item) => item !== page.mainFrame())!;
  const log = () => frame.evaluate(() => (globalThis as unknown as { loveLog: string[] }).loveLog);
  const sees = async (line: string | RegExp) => {
    await expect
      .poll(log, { timeout: 20_000 })
      .toContainEqual(typeof line === 'string' ? line : expect.stringMatching(line));
  };
  return { page, frame, console: messages, log, sees };
}

const said = (session: Session, text: RegExp) =>
  expect.poll(() => session.console.filter((line) => text.test(line)).length, { timeout: 20_000 }).toBeGreaterThan(0);

async function run(
  browser: Browser,
  game: Game,
  mode: 'play' | 'edit',
  body: (session: Session) => Promise<void>,
  initial?: object,
) {
  const session = await open(browser, game, mode, initial);
  try {
    await body(session);
    expect(await session.page.evaluate(() => window.loveDesignHost.seen.errors)).toEqual([]);
  } finally {
    await session.page.close();
  }
}

const apply = (session: Session, globals: Record<string, unknown>) =>
  session.page.evaluate((value) => window.loveDesignHost.apply(value), globals);

/** The slider and the values a game loads with. */
function sliderTests(browser: () => Browser) {
  test('has a stored value on the first line of main.lua', () =>
    run(
      browser(),
      'design',
      'play',
      async (session) => {
        await session.sees(`first|7|${hex('Title')}`);
        await session.sees('frame|7');
      },
      { 'player.speed': 7 },
    ));

  test.each(['play', 'edit'] as const)('uses a moved slider in the next frame and on undo, in %s', (mode) =>
    run(browser(), 'design', mode, async (session) => {
      await session.sees(`first|1|${hex('Title')}`);
      await apply(session, { 'player.speed': 4 });
      await session.sees(`design|4|8|player.speed|${hex('Title')}`);
      await session.sees('frame|4');
      await apply(session, {});
      await session.sees(`design|1|2|player.speed|${hex('Title')}`);
      expect(await session.page.evaluate(() => window.loveDesignHost.seen.applied)).toEqual(['live', 'live']);
    }),
  );

  test('redraws a paused game without running its clock, with a design and a pause sent together', () =>
    run(browser(), 'design', 'edit', async (session) => {
      await session.sees('frame|1');
      const before = await session.page.screenshot();
      await session.page.evaluate(() => {
        window.loveDesignHost.apply({ 'player.speed': 8 });
        window.loveDesignHost.pause();
      });
      await session.sees('design|8|16|player.speed|' + hex('Title'));
      await session.sees(/^focus\|false\|/);
      await apply(session, { 'player.speed': 12 });
      await session.sees(/^design\|12\|/);
      await expect.poll(async () => (await session.page.screenshot()).equals(before)).toBe(false);
      // The first value again gives the first picture, not the one of the change before (#4431).
      await apply(session, { 'player.speed': 1 });
      await expect.poll(async () => (await session.page.screenshot()).equals(before)).toBe(true);
      await apply(session, { 'player.speed': 2 });
      const ticks = (await session.log()).find((line) => line.startsWith('focus|false|'))!.split('|')[2];
      expect((await session.log()).filter((line) => line === 'frame|12')).toEqual([]);
      await session.page.evaluate(() => window.loveDesignHost.resume());
      await session.sees(`focus|true|${ticks}`);
      await session.sees('frame|2');
    }));
}

/** Text, errors and buttons. */
function callbackTests(browser: () => Browser) {
  test('passes any text through as text', () =>
    run(browser(), 'design', 'edit', async (session) => {
      const texts = [
        'He said "hi"\n]]',
        'back\\slash \\" \\n \\',
        '"]] os.exit() --[[\r\n',
        'nul\0' + '123\0',
        'é 🎮 \t\u001a',
        'long ]] " \\ \n'.repeat(5000),
      ];
      for (const [index, text] of texts.entries()) {
        await apply(session, { 'title.text': text });
        await expect
          .poll(async () => (await session.log()).filter((line) => line.startsWith('design|')).length)
          .toBe(index + 2);
        expect((await session.log()).filter((line) => line.startsWith('design|')).at(-1)).toBe(
          `design|1|2|title.text|${hex(text)}`,
        );
      }
      await apply(session, { 'title.text': 'lone \ud800' });
      await session.sees(`design|1|2|title.text|${hex('lone \ufffd')}`);
    }));

  test('goes on after onDesign raises an error, naming the control', () =>
    run(browser(), 'design', 'edit', async (session) => {
      await session.sees('frame|1');
      await apply(session, { 'player.speed': 13 });
      await said(session, /OGM: onDesign failed for player\.speed:.*thirteen/);
      await apply(session, { 'player.speed': 3 });
      await session.sees('frame|3');
    }));

  test('calls onAction for a declared button, running or paused', () =>
    run(browser(), 'design', 'edit', async (session) => {
      await session.sees('frame|1');
      await session.page.evaluate(() => window.loveDesignHost.action('player.jump'));
      await session.sees('action|player.jump');
      await session.page.evaluate(() => {
        window.loveDesignHost.pause();
        window.loveDesignHost.action('player.jump');
      });
      await expect
        .poll(async () => (await session.log()).filter((line) => line === 'action|player.jump').length)
        .toBe(2);
    }));

  test('plays a game that never touches love.ogm as before, and warns about an unhandled button', () =>
    run(browser(), 'quiet', 'edit', async (session) => {
      await session.sees('ticks|10');
      await apply(session, { 'player.speed': 9 });
      await session.page.evaluate(() => window.loveDesignHost.action('player.jump'));
      await said(session, /OGM: no love\.ogm\.onAction for player\.jump/);
      const count = (await session.log()).length;
      await expect.poll(async () => (await session.log()).length).toBeGreaterThan(count);
      expect(session.console.filter((line) => /failed|could not/.test(line))).toEqual([]);
    }));
}

/** The page's own player is a guest on seat 1: an SDK that waits for the host's pictures would freeze his game. */
function roomTests(browser: () => Browser) {
  test('takes part in a room: hears the others, answers one of them, and hears the match begin', () =>
    run(browser(), 'online', 'play', async (session) => {
      await session.sees('room|none');
      const room = (t: string, payload: object) =>
        session.page.evaluate(([type, body]) => window.loveDesignHost.room(type, body), [t, payload] as const);
      const sent = () => session.page.evaluate(() => window.loveDesignHost.seen.net);
      const players = [0, 1].map((playerIndex) => ({ playerIndex, name: `P${playerIndex}`, connected: true }));
      expect(await sent()).toEqual([['host.pause', { page: 'more' }]]);
      await room('net.role', { role: 'peer' });
      await room('net.players', { local: 1, players });
      await session.sees('room|1 2 nil 0');
      await expect.poll(sent).toContainEqual(['net.ready', { ready: true }]);
      const event = { id: '0-1', seq: 1, from: 0, target: 'all' };
      await room('net.event', { ...event, epoch: 'lobby', data: btoa('one "]] --\ntwo') });
      await session.sees('heard|0|one "]] --\ntwo');
      await expect.poll(sent).toContainEqual([
        'net.event',
        expect.objectContaining({
          epoch: 'lobby',
          from: 1,
          target: 'seat',
          to: 0,
          data: btoa('back, one "]] --\ntwo'),
        }),
      ]);
      const seats = players.map(({ playerIndex: seat, name }) => ({
        ...{ seat, name, userId: `seat-${seat}`, team: 0, connected: true, ready: true },
        ...{ forfeited: false, spectator: false },
      }));
      await room('net.start', { epoch: 'm1', mode: 'host', startAt: 0, seed: 1, primarySeat: 0, seats });
      await session.sees('room|1 2 m1 0');
      expect((await sent()).filter(([type]) => type === 'net.snapshot')).toEqual([]);
      await room('net.room.detached', {});
      await expect.poll(async () => (await session.log()).at(-1)).toBe('room|none');
    }));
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
    sliderTests(() => browser);
    callbackTests(() => browser);
    roomTests(() => browser);
  });
}

register('Chromium', () => {
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  return launch(env.GM_VERIFY_SOFTWARE_GL === true);
});
register('WebKit', launchWebkit, existsSync(webkit.executablePath()));
