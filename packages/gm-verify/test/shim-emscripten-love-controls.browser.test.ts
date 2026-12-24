import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import type { GameManifest } from '@ogm/contracts';
import type { Browser, CDPSession, Frame, Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../../services/games-host/src/frame-observer.js';
import type { LoveConfigV1 } from '../../sdk/src/shim-emscripten/love/config.js';
import { stageLove } from '../../sdk/src/shim-emscripten/love/stage.js';
import { launch } from '../src/browser.js';
import { serveStatic } from '../src/server.js';
import { bundleFixture } from './shim-frame-fixture.js';

declare global {
  interface Window {
    loveLog: string[];
    loveResumes: number;
    loveHost: {
      seen: { drawn: boolean; pauses: number; rawKeys: string[]; errors: string[] };
      pause(): void;
      resume(): void;
    };
  }
}

type Point = { id: number; x: number; y: number };

const fixture = fileURLToPath(new URL('../fixtures/shims/love/', import.meta.url));
const revision = '1234567890abcdef1234567890abcdef12345678';
const main = `
local held = '0'
local menu = false
local function log(...) love.system.openURL('fixture:' .. table.concat({...}, '|')) end
function love.load()
  local tone = love.sound.newSoundData(4410, 44100, 16, 1)
  for i = 0, 4409 do tone:setSample(i, 0.5 * math.sin(i * math.pi / 25)) end
  local source = love.audio.newSource(tone)
  source:setLooping(true)
  source:play()
  log('ready')
end
function love.keypressed(key)
  log('press', key)
  if key == 'space' then love.keyboard.setTextInput(true, 10, 20, 200, 40) end
  if key == 'return' then love.keyboard.setTextInput(false) end
  if key == 'escape' then
    menu = not menu
    love.ogm.controls(menu and 'menu' or 'gameplay')
  end
end
function love.keyreleased(key) log('release', key) end
function love.textinput(text) log('text', text) end
local function touch(kind)
  return function(_, x, y) log('touch', kind, math.floor(x + 0.5), math.floor(y + 0.5)) end
end
love.touchpressed, love.touchmoved, love.touchreleased = touch('start'), touch('move'), touch('end')
function love.mousepressed(_, _, _, istouch) if not istouch then log('mouse') end end
function love.update()
  local now = tostring(#love.touch.getTouches())
  for _, key in ipairs({'up', 'down', 'left', 'right', 'space', 'escape'}) do
    if love.keyboard.isDown(key) then now = now .. ',' .. key end
  end
  if now ~= held then
    held = now
    log('held', now)
  end
end
function love.draw() love.graphics.rectangle('fill', 0, 0, 160, 180) end
`;
const conf = 'function love.conf(t) t.window.width=320; t.window.height=180 end\n';
const key = (name: string, keyCode: number, code = name) => ({ code, key: name, keyCode });
const jump = { action: 'jump', icon: 'jump', label: 'Jump', behavior: 'hold' } as const;
const back = { action: 'back', icon: 'back', label: 'Back', behavior: 'tap' } as const;

type Game = { keys: LoveConfigV1['keys']; manifest: Pick<GameManifest, 'inputs'> & Partial<GameManifest> };
const games = {
  /** What the preset could already stage. */
  button: {
    keys: { jump: key(' ', 32, 'Space') },
    manifest: { inputs: { actions: {}, controls: { gameplay: { layout: 'tap', buttons: [jump] } } } },
  },
  pointer: {
    keys: {},
    manifest: {
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'fixed' },
      inputs: {
        actions: { cursor: 'stick', click: 'button', context: 'button', drag: 'button', zoom: 'axis' },
        controls: {
          gameplay: {
            layout: 'tap',
            kind: 'pointer',
            touchEvents: true,
            pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' },
            buttons: [],
          },
        },
      },
    },
  },
  stick: {
    keys: {
      move: {
        up: key('ArrowUp', 38),
        down: key('ArrowDown', 40),
        left: key('ArrowLeft', 37),
        right: key('ArrowRight', 39),
      },
      jump: key(' ', 32, 'Space'),
      back: key('Escape', 27),
    },
    manifest: {
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'fixed' },
      controlBindings: {
        ArrowRight: 'move.right',
        ArrowUp: 'move.up',
        Space: 'jump',
        KeyM: 'back',
        KeyP: 'hostPause',
      },
      inputs: {
        actions: {},
        controls: {
          gameplay: {
            layout: 'stick',
            stick: 'move',
            stickZone: { width: 0.4, height: 0.5 },
            touchEvents: true,
            buttons: [jump, back],
          },
        },
      },
    },
  },
  /** Walks with the floating stick and picks in its menu, which Escape opens and closes, with the D-pad. */
  screens: {
    keys: {
      move: {
        up: key('ArrowUp', 38),
        down: key('ArrowDown', 40),
        left: key('ArrowLeft', 37),
        right: key('ArrowRight', 39),
      },
      jump: key(' ', 32, 'Space'),
      back: key('Escape', 27),
    },
    manifest: {
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'fixed' },
      inputs: {
        actions: {},
        controls: {
          gameplay: { layout: 'stick', stick: 'move', buttonLayout: 'diamond', buttons: [jump, back] },
          menu: { layout: 'dpad', stick: 'move', buttonLayout: 'diamond', buttons: [jump, back] },
        },
      },
    },
  },
} satisfies Record<string, Game>;

let browser: Browser | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let gameServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-love-controls-'));
  const [source, host, assets] = ['game', 'host', 'assets'].map((name) => join(work, name)) as [string, string, string];
  await Promise.all([source, host, assets].map((directory) => mkdir(directory)));
  await Promise.all([
    writeFile(join(source, 'main.lua'), main),
    writeFile(join(source, 'conf.lua'), conf),
    writeFile(join(assets, FRAME_OBSERVER_FILE), FRAME_OBSERVER),
    writeFile(
      join(assets, 'index.html'),
      `<script src="./${FRAME_OBSERVER_FILE}"></script><canvas id="game"></canvas><script type="module" src="./game.js"></script>`,
    ),
    writeFile(
      join(host, 'index.html'),
      `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
      <style>html, body, #game { height: 100%; margin: 0; overflow: hidden }</style>
      <div id="game"></div><script type="module" src="./host.js"></script>`,
    ),
    bundleFixture(join(fixture, 'controls-game.mjs'), join(assets, 'game.js')),
    bundleFixture(join(fixture, 'controls-host.mjs'), join(host, 'host.js')),
  ]);
  [hostServer, gameServer] = await Promise.all([serveStatic(host), serveStatic(assets, { game: true })]);
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  browser = await launch(env.GM_VERIFY_SOFTWARE_GL === true, false, true);
});
afterAll(async () => {
  await Promise.all([browser?.close(), hostServer?.close(), gameServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

async function stage(name: keyof typeof games): Promise<void> {
  const { keys, manifest }: Game = games[name];
  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
  const cwd = process.cwd();
  try {
    process.chdir(work);
    const { config } = await stageLove(
      {
        version: 1,
        sourceRevision: revision,
        gameDir: 'game',
        identity: 'fixture',
        saveFiles: [],
        keys,
        canvasId: 'game',
        viewport: { width: 320, height: 180 },
        mount: `runtime/${name}`,
        publicDir: 'assets',
      },
      {
        upstreamVersion: revision,
        inputs: [
          { path: 'game/main.lua', sha256: sha256(main) },
          { path: 'game/conf.lua', sha256: sha256(conf) },
        ],
      },
    );
    await writeFile(join(work, 'assets', `${name}.json`), JSON.stringify({ config, manifest }));
  } finally {
    process.chdir(cwd);
  }
}

class Player {
  private constructor(
    readonly page: Page,
    readonly game: Frame,
    private readonly cdp: CDPSession,
  ) {}

  static async open(
    name: keyof typeof games,
    touch: boolean,
    insets?: { top: number; right: number; bottom: number; left: number },
  ): Promise<Player> {
    await stage(name);
    const page = await browser!.newPage({
      viewport: { width: 844, height: 390 },
      ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
    });
    const cdp = await page.context().newCDPSession(page);
    if (insets) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto(`${hostServer!.url}?${new URLSearchParams({ games: gameServer!.url, fixture: name })}`);
    await expect.poll(() => page.frames().length, { timeout: 20_000 }).toBe(2);
    const player = new Player(page, page.frames()[1]!, cdp);
    await player.sees('ready');
    await expect.poll(async () => (await player.host()).drawn, { timeout: 30_000 }).toBe(true);
    return player;
  }

  log = () => this.game.evaluate(() => [...(window.loveLog ?? [])]);
  clear = () => this.game.evaluate(() => void window.loveLog.splice(0));
  async resume(): Promise<void> {
    const before = await this.game.evaluate(() => window.loveResumes);
    await this.page.evaluate(() => window.loveHost.resume());
    await expect.poll(() => this.game.evaluate(() => window.loveResumes)).toBe(before + 1);
  }
  host = () => this.page.evaluate(() => window.loveHost.seen);
  sees = (line: string) => expect.poll(this.log, { timeout: 30_000 }).toContain(line);

  touches = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) =>
    this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });

  async center(selector: string, id: number): Promise<Point> {
    const box = (await this.page.locator(selector).boundingBox())!;
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  /** The page position of a point given in the game's own 320 by 180 units. */
  async on(x: number, y: number, id: number): Promise<Point> {
    const rect = await this.game.evaluate(() => {
      const { left, top, width, height } = document.querySelector('canvas')!.getBoundingClientRect();
      return { left, top, width, height };
    });
    return { id, x: rect.left + (x / 320) * rect.width, y: rect.top + (y / 180) * rect.height };
  }
}

test('keeps the host controls up and the key down while a finger holds a button', async () => {
  const player = await Player.open('button', true);
  try {
    const finger = await player.center('[data-action="jump"]', 1);
    await player.touches('touchStart', [finger]);
    await player.sees('held|0,space');
    await player.page.waitForTimeout(500);
    expect(await player.page.locator('[data-action="jump"]').isVisible()).toBe(true);
    expect(await player.log()).not.toContain('release|space');
    await player.touches('touchEnd', []);
    await player.sees('release|space');
    expect((await player.log()).filter((line) => line === 'press|space')).toHaveLength(1);
  } finally {
    await player.page.close();
  }
});

test('puts a touch under the finger when the canvas keeps clear of safe areas', async () => {
  const player = await Player.open('pointer', true, { top: 0, right: 47, bottom: 21, left: 47 });
  try {
    const canvas = await player.on(0, 0, 0);
    expect(canvas.x).toBeGreaterThanOrEqual(47);
    const finger = await player.on(20, 160, 1);
    await player.touches('touchStart', [finger]);
    await player.touches('touchEnd', []);
    await player.sees('touch|start|20|160');
  } finally {
    await player.page.close();
  }
});

const presses = (log: string[]) => log.filter((line) => line.startsWith('press|'));

test('drives the arrow keys from the host stick and Escape from its Back button, once per press', async () => {
  const player = await Player.open('stick', true);
  try {
    const rest = await player.center('[data-ogm-stick-zone="move"]', 1);
    await player.touches('touchStart', [rest]);
    await player.touches('touchMove', [{ ...rest, x: rest.x + 60 }]);
    await player.sees('held|0,right');
    await player.touches('touchMove', [{ ...rest, x: rest.x + 45, y: rest.y - 45 }]);
    await player.sees('held|0,up,right');
    await player.touches('touchEnd', []);
    await player.sees('release|up');
    await player.sees('release|right');
    await player.touches('touchStart', [await player.center('[data-action="back"]', 2)]);
    await player.touches('touchEnd', []);
    await player.sees('release|escape');
    expect(presses(await player.log())).toEqual(['press|right', 'press|up', 'press|escape']);
    /* A tap by the drawn stick is the controls'. Farther off, one that does not steer is the game's. */
    await player.touches('touchStart', [await player.on(20, 160, 3)]);
    await player.touches('touchStart', [await player.on(20, 160, 3), await player.on(80, 100, 4)]);
    await player.touches('touchEnd', []);
    await player.sees('touch|end|80|100');
    expect((await player.log()).filter((line) => /^press|start/.test(line))).toHaveLength(4);
    expect(await player.host()).toMatchObject({ pauses: 0, errors: [] });
  } finally {
    await player.page.close();
  }
});

test("swaps the stick for the D-pad on the game's word, and a finger held through the change lets go", async () => {
  const player = await Player.open('screens', true);
  try {
    const { page } = player;
    const [pad, zone] = [page.locator('[data-dpad]'), page.locator('[data-ogm-stick-zone="move"]')];
    const shared = () => page.locator('[data-action="jump"]').boundingBox();
    const before = await shared();
    const rest = await player.center('[data-ogm-stick-zone="move"]', 1);
    const thumb = { ...rest, x: rest.x + 60 };
    await player.touches('touchStart', [rest]);
    await player.touches('touchMove', [thumb]);
    await player.sees('held|0,right');
    const toggle = await player.center('[data-action="back"]', 2);
    await player.touches('touchStart', [thumb, toggle]);
    await expect.poll(() => pad.isVisible()).toBe(true);
    await player.sees('release|right');
    expect(await zone.count()).toBe(0);
    expect(await shared()).toEqual(before);
    /* Both fingers are still down on the new screen, and do nothing there until they lift. */
    await player.touches('touchMove', [{ ...thumb, y: thumb.y - 40 }, toggle]);
    await player.touches('touchEnd', []);
    expect(presses(await player.log())).toEqual(['press|right', 'press|escape']);

    const up = await player.center('[data-direction="up"]', 3);
    await player.touches('touchStart', [up]);
    await player.sees('held|0,up');
    await player.touches('touchStart', [up, { ...toggle, id: 4 }]);
    await expect.poll(() => zone.count()).toBe(1);
    await player.sees('release|up');
    expect(await pad.count()).toBe(0);
    expect(await shared()).toEqual(before);
    await player.touches('touchEnd', []);
    expect(presses(await player.log())).toEqual(['press|right', 'press|escape', 'press|up', 'press|escape']);
    expect(await player.host()).toMatchObject({ pauses: 0, errors: [] });
  } finally {
    await player.page.close();
  }
});

test('passes touches on the game beside a held stick, and lets go of them all when the host pauses', async () => {
  const player = await Player.open('stick', true);
  try {
    const rest = await player.center('[data-ogm-stick-zone="move"]', 1);
    const stick = { ...rest, x: rest.x + 60 };
    await player.touches('touchStart', [rest]);
    await player.touches('touchMove', [stick]);
    await player.sees('held|0,right');
    const first = await player.on(200, 60, 2);
    await player.touches('touchStart', [stick, first]);
    await player.touches('touchStart', [stick, first, await player.on(240, 90, 3)]);
    await player.sees('held|2,right');
    await player.touches('touchMove', [stick, await player.on(180, 50, 2), await player.on(260, 100, 3)]);
    await player.sees('touch|move|260|100');
    const played = await player.log();
    expect(played).toEqual(expect.arrayContaining(['touch|start|200|60', 'touch|start|240|90', 'touch|move|180|50']));
    expect(played).not.toContain('release|right');

    /* The game cannot see the fingers lift during the pause, so nothing may still be held when it goes on. */
    await player.clear();
    await player.page.evaluate(() => window.loveHost.pause());
    await player.touches('touchEnd', []);
    await player.resume();
    await player.sees('held|0');
    await player.page.waitForTimeout(500);
    const resumed = await player.log();
    expect(resumed.filter((line) => line.startsWith('touch|end'))).toHaveLength(2);
    expect(resumed.filter((line) => !line.startsWith('touch|end')).sort()).toEqual(['held|0', 'release|right']);
  } finally {
    await player.page.close();
  }
});

test('types on a physical keyboard without pressing bound keys, and keeps Escape for the host pause', async () => {
  const player = await Player.open('stick', false);
  const { keyboard } = player.page;
  try {
    await player.game.locator('canvas').click();
    await player.sees('mouse');
    await keyboard.press('KeyM');
    await player.sees('release|escape');
    await keyboard.press('Escape');
    await expect.poll(async () => (await player.host()).pauses).toBe(1);
    await player.resume();

    /* The fixture asks for text on Space and stops on Return. */
    await keyboard.press('Space');
    await player.sees('release|space');
    expect(presses(await player.log())).toEqual(['press|escape', 'press|space']);
    await player.clear();
    await keyboard.type('mM 7p');
    await keyboard.press('Control+KeyM');
    await keyboard.press('Backspace');
    await keyboard.press('Escape');
    await expect.poll(async () => (await player.host()).pauses).toBe(2);
    await player.resume();
    await keyboard.press('Enter');
    await player.sees('release|return');
    expect(await player.log()).toEqual([
      ...['text|m', 'text|M', 'text| ', 'text|7', 'text|p'],
      ...['press|backspace', 'release|backspace', 'press|return', 'release|return'],
    ]);
    /* The same letter is the player's pause key again. */
    await keyboard.press('KeyP');
    await expect.poll(async () => (await player.host()).pauses).toBe(3);
    await player.resume();

    /* A key held over the pause is let go, and counts again once it was really released. */
    await player.clear();
    await keyboard.down('ArrowRight');
    await player.sees('held|0,right');
    await player.page.evaluate(() => window.loveHost.pause());
    await player.resume();
    await player.sees('held|0');
    await keyboard.up('ArrowRight');
    await keyboard.press('ArrowRight');
    await expect.poll(async () => presses(await player.log())).toEqual(['press|right', 'press|right']);
    expect(await player.host()).toMatchObject({ pauses: 3, rawKeys: [], errors: [] });
  } finally {
    await player.page.close();
  }
});

/** Reports the game's log and any sound that leaves it to the console, and gives the host page a controller. */
function report() {
  addEventListener('ogm-love-message', (event) => console.log((event as CustomEvent<string>).detail));
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
  AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: never[]) {
    if (to instanceof AudioDestinationNode) {
      const meter = new AnalyserNode(this.context);
      const wave = new Float32Array(meter.fftSize);
      connect.call(this, meter);
      setInterval(() => {
        meter.getFloatTimeDomainData(wave);
        if (wave.some((value) => Math.abs(value) > 0.01)) console.log('heard');
      }, 100);
    }
    return connect.call(this, to, ...rest);
  } as typeof connect;
  if (window !== top) return;
  const button = { pressed: false, touched: false, value: 0 };
  const buttons = Array.from({ length: 17 }, () => ({ ...button }));
  const pad = { id: 'Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons };
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
  addEventListener('load', () => dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad })));
  Object.assign(window, {
    pressBack(down: boolean) {
      buttons[1] = { pressed: down, touched: down, value: Number(down) };
      pad.timestamp++;
    },
  });
}

/**
 * Opens the game on another site than the page, as the games host is. Playwright's `evaluate` counts as a gesture in
 * the frame it runs in, so these runs read the console and reach the page through CDP, which does not.
 */
async function listen(tapped: boolean) {
  await stage('stick');
  const page = await browser!.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const lines: string[] = [];
  page.on('console', (message) => lines.push(message.text().replace('ogm-url:fixture:', '')));
  await page.addInitScript(report);
  const cdp = await page.context().newCDPSession(page);
  const read = async (expression: string) =>
    (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value as never;
  /* A finger rests before it lifts. The browser counts a page's first touch only when it does. */
  const tap = async ([x, y]: [number, number], pull = 0) => {
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ id: 1, x, y }]);
    if (pull) await touch('touchMove', [{ id: 1, x: x + pull, y }]);
    await page.waitForTimeout(300);
    await touch('touchEnd', []);
  };
  const control = (selector: string): Promise<[number, number]> =>
    read(`(({ x, y }) => [x + 20, y + 20])(document.querySelector('${selector}').getBoundingClientRect())`);
  const games = gameServer!.url.replace('127.0.0.1', 'localhost');
  await page.goto(`${hostServer!.url}?${new URLSearchParams({ games, fixture: 'stick', ...(tapped && { tap: '' }) })}`);
  if (tapped) await tap([422, 60]);
  await expect.poll(() => lines, { timeout: 30_000 }).toContain('ready');
  await page.waitForTimeout(1000);
  expect(lines).not.toContain('heard');
  const press = {
    button: async () => tap(await control('[data-action="back"]')),
    touch: () => tap([422, 60]),
    stick: async () => tap(await control('[data-stick="move"]'), 50),
    async controller() {
      await read('pressBack(true)');
      await page.waitForTimeout(100);
      await read('pressBack(false)');
    },
  };
  return { page, lines, press };
}

test.each([
  { route: 'button', tapped: false },
  { route: 'touch', tapped: false },
  { route: 'stick', tapped: false },
  { route: 'controller', tapped: true },
] as const)('starts the sound on a host $route (page tapped before: $tapped)', async ({ route, tapped }) => {
  const { page, lines, press } = await listen(tapped);
  try {
    await press[route]();
    await expect.poll(() => lines, { timeout: 10_000 }).toContain('heard');
  } finally {
    await page.close();
  }
});

test('leaves the sound off when the player has never tapped the page, whatever the host passes on', async () => {
  const { page, lines, press } = await listen(false);
  try {
    await press.controller();
    await expect.poll(() => lines, { timeout: 10_000 }).toContain('release|escape');
    await page.waitForTimeout(1000);
    expect(lines).not.toContain('heard');
  } finally {
    await page.close();
  }
});
