import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import type { GameManifest } from '@ogm/contracts';
import type { Browser, Frame, Page } from 'playwright';
import { afterAll, beforeAll, expect } from 'vitest';

import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../../services/games-host/src/frame-observer.js';
import type { LoveConfigV1 } from '../../sdk/src/shim-emscripten/love/config.js';
import { stageLove } from '../../sdk/src/shim-emscripten/love/stage.js';
import { webkitTouch, type Touch } from '../app-capture/webkit-touch.js';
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
function love.mousepressed(_, _, button, istouch)
  if not istouch then log('mouse') end
  if button == 2 then
    menu = not menu
    love.ogm.controls(menu and 'menu' or 'gameplay')
  end
end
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

type Game = {
  keys: LoveConfigV1['keys'];
  textInput?: LoveConfigV1['textInput'];
  manifest: Pick<GameManifest, 'inputs'> & Partial<GameManifest>;
};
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
  /** Walks with the stick upright and the D-pad sideways, where Jump has no room. Its menu is the same either way. */
  turns: {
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
          gameplay: { layout: 'stick', stick: 'move', buttons: [jump, back], landscape: 'gameplay-low' },
          'gameplay-low': { layout: 'dpad', stick: 'move', buttons: [back] },
          menu: { layout: 'tap', buttons: [jump, back] },
        },
      },
    },
  },
  /** Declares what its one text field holds. */
  field: {
    keys: { jump: key(' ', 32, 'Space') },
    textInput: { kind: 'name', maxLength: 6 },
    manifest: { inputs: { actions: {}, controls: { gameplay: { layout: 'tap', buttons: [jump] } } } },
  },
  /** Two sets whose first button is another key, so a controller shows which one it has. */
  sets: {
    keys: { jump: key(' ', 32, 'Space'), use: key('e', 69, 'KeyE'), back: key('Escape', 27) },
    manifest: {
      inputs: {
        actions: {},
        controls: {
          gameplay: { layout: 'tap', buttons: [jump, back] },
          menu: { layout: 'tap', buttons: [{ ...jump, action: 'use', icon: 'use', label: 'Use' }, back] },
        },
      },
    },
  },
  /** A pointer for its own screen, and buttons for its menu. */
  mouse: {
    keys: { back: key('Escape', 27) },
    manifest: {
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'fixed' },
      inputs: {
        actions: { cursor: 'stick', click: 'button', context: 'button', drag: 'button', zoom: 'axis' },
        controls: {
          gameplay: {
            layout: 'tap',
            kind: 'pointer',
            pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' },
            buttons: [],
          },
          menu: { layout: 'tap', buttons: [back] },
        },
      },
    },
  },
} satisfies Record<string, Game>;

let browser: Browser | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let gameServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let work: string;

const startChromium = () => {
  const env = loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } });
  return launch(env.GM_VERIFY_SOFTWARE_GL === true, false, true);
};

/** Serve the host and the games for one test file, or for one browser of it. */
export function serveLoveGames(start: () => Promise<Browser> = startChromium): void {
  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'ogm-love-controls-'));
    const [source, host, assets] = ['game', 'host', 'assets'].map((name) => join(work, name)) as [
      string,
      string,
      string,
    ];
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
    browser = await start();
  });
  afterAll(async () => {
    await Promise.all([browser?.close(), hostServer?.close(), gameServer?.close()]);
    if (work) await rm(work, { recursive: true, force: true });
  });
}

export async function stage(name: keyof typeof games): Promise<void> {
  const { keys, manifest, textInput }: Game = games[name];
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
    await writeFile(join(work, 'assets', `${name}.json`), JSON.stringify({ config, manifest, textInput }));
  } finally {
    process.chdir(cwd);
  }
}

export class Player {
  private constructor(
    readonly page: Page,
    readonly game: Frame,
    private readonly touch: Touch,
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
    const webkit = browser!.browserType().name() === 'webkit';
    const cdp = webkit ? undefined : await page.context().newCDPSession(page);
    if (insets) await cdp!.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto(`${hostServer!.url}?${new URLSearchParams({ games: gameServer!.url, fixture: name })}`);
    await expect.poll(() => page.frames().length, { timeout: 20_000 }).toBe(2);
    const player = new Player(page, page.frames()[1]!, cdp ?? webkitTouch(page));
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
    this.touch.send('Input.dispatchTouchEvent', { type, touchPoints });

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

/** Gives the host page a controller, the one device this player has. */
export async function plug(player: Player) {
  await player.page.evaluate(() => {
    const button = { pressed: false, touched: false, value: 0 };
    const buttons = Array.from({ length: 17 }, () => ({ ...button }));
    const axes = [0, 0, 0, 0];
    const pad = { id: 'Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes, buttons };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }));
    Object.assign(window, {
      padButton(index: number, down: boolean) {
        buttons[index] = { pressed: down, touched: down, value: Number(down) };
        pad.timestamp++;
      },
    });
  });
  /* Held long enough for the host's next poll of the controller, and let go for the one after. */
  return async (index: number) => {
    for (const down of [true, false]) {
      await player.page.evaluate(
        ([at, held]) => (window as unknown as { padButton(at: number, held: boolean): void }).padButton(at!, !!held),
        [index, Number(down)],
      );
      await player.page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))),
      );
    }
  };
}

/** A page of the shared browser, for a test that opens the game without a player. */
export const newPage = (options: Parameters<Browser['newPage']>[0]) => browser!.newPage(options);

/** Where the shell and the staged games are served. */
export const serverUrls = () => ({ host: hostServer!.url, games: gameServer!.url });

export const presses = (log: string[]) => log.filter((line) => line.startsWith('press|'));
