import sharp from 'sharp';
import { vi } from 'vitest';

import { quietContext } from './helpers.js';

/** What the game's picture shows. The stick is held between a pointerdown and a pointerup. */
export type World = {
  /** The page of a prompt over the lower part; undefined while none is open. */
  prompt?: number | undefined;
  /** The highlighted line of the game's own menu; undefined while it is closed. */
  menu?: number | undefined;
  hero: number;
  /** The clock of something that moves by itself. */
  turn?: number;
  /** Marks a blow leaves, in another place each time. */
  blows: number;
};
export type PromptGame = {
  start?: Partial<World>;
  buttons: Record<string, (world: World) => void>;
  /** What the held stick does in 100 ms; `way` is 1 to the right and -1 to the left. */
  stick(world: World, way: number): void;
  /** What the game says about itself in a replay keyframe; most games say nothing. */
  state?(world: World): unknown;
  /** What goes on by itself in 100 ms. */
  time?(world: World): void;
};

const FRAME = { x: 0, y: 0, width: 160, height: 320 };

function picture({ prompt, menu, hero, blows }: World): Promise<Buffer> {
  const { width, height } = FRAME;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      let light = Math.floor(y / 16) % 2 ? 110 : 60;
      if (x >= hero && x < hero + 24 && y >= 60 && y < 84) light = 240;
      if (blows && y >= 100 && y < 124 && Math.floor(x / 32) === blows % 5) light = 250;
      if (menu !== undefined && y >= 160) light = Math.floor((y - 160) / 24) === menu ? 250 : 20;
      /* The words of a prompt fill little of its box. */
      if (prompt !== undefined && y >= 200) light = y < 232 && (Math.floor(x / 8) * 7 + prompt * 5) % 11 < 5 ? 250 : 20;
      pixels.fill(light, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 1 })
    .toBuffer();
}

/** A browser that plays one such game on a clock only its own waits move: `Date` has to be faked. */
export function promptBrowser(game: PromptGame) {
  const newContext = async () => {
    const world: World = { hero: 10, blows: 0, ...game.start };
    let held = false;
    let way = 1;
    let centre = 0;
    const wait = async (ms: number) => {
      vi.setSystemTime(Date.now() + ms);
      for (let spent = 0; spent < ms; spent += 100) {
        game.time?.(world);
        if (held) game.stick(world, way);
      }
    };
    const absent = {
      isVisible: async () => false,
      waitFor: async () => Promise.reject(new Error('not visible')),
      or: () => absent,
      filter: () => absent,
      first: () => absent,
    };
    const leave = { ...absent, isVisible: async () => true, or: () => leave, filter: () => leave, first: () => leave };
    const stick = {
      isVisible: async () => true,
      waitFor: async () => undefined,
      boundingBox: async () => ({ x: 10, y: 280, width: 30, height: 30 }),
      dispatchEvent: async (type: string, { clientX }: { clientX: number }) => {
        if (type !== 'pointermove') held = type === 'pointerdown';
        if (type === 'pointerdown') centre = clientX;
        if (type === 'pointermove') way = Math.sign(clientX - centre);
      },
    };
    const button = (action: string) => {
      const found = {
        ...absent,
        isVisible: async () => true,
        tap: async () => undefined,
        evaluate: async () => {
          await wait(200);
          game.buttons[action]!(world);
        },
        filter: () => found,
        first: () => found,
      };
      return found;
    };
    const locator = (selector: string) => {
      if (selector === '.game-frame') return { boundingBox: async () => FRAME };
      if (selector === '[data-stick="move"]') return { first: () => stick };
      const action = /^button\[data-action="([^"]+)"\]/u.exec(selector)?.[1];
      if (action) return button(action);
      return {
        ...absent,
        evaluateAll: async () => (selector.startsWith('button[data-action]') ? Object.keys(game.buttons) : []),
      };
    };
    const mainFrame = {};
    const page = {
      mainFrame: () => mainFrame,
      route: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      goto: vi.fn(),
      waitForResponse: async () => ({ status: () => 200 }),
      isClosed: () => false,
      waitForTimeout: wait,
      evaluate: async (run: () => unknown) => {
        if (run.name === 'waitForFrameBudget') return { met: true, gaps: [16] };
        if (run.name === 'samplePlayFrames') return 30;
        if (String(run).includes('keyframes')) return game.state && { tick: Date.now(), state: game.state(world) };
        if (String(run).includes('captureReplay')) return undefined;
        const seen = ['load.frame', 'load.done'].map((t, index) => ({ dir: 'in', t, ms: index, n: 1 }));
        return { bridge: 'ready', trace: seen };
      },
      getByRole: (_role: string, options?: { name?: string }) => (options?.name === 'Leave game' ? leave : absent),
      frameLocator: () => ({}),
      locator,
      screenshot: async () => {
        await wait(40);
        return picture(world);
      },
      keyboard: { down: vi.fn(), up: vi.fn() },
      mouse: { move: vi.fn(), down: vi.fn(), up: vi.fn() },
    };
    return {
      ...quietContext,
      exposeBinding: vi.fn(),
      newPage: async () => page,
      newCDPSession: async () => ({}),
      close: vi.fn(),
    };
  };
  return { newContext, close: async () => undefined };
}
