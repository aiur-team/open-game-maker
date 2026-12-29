import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameFault, InputPlay } from '../app-capture/input-play.js';

const CELLS = 1_000;
let clock = 0;

/** What a control does to the picture and to the state the game reports. */
type World = {
  hero: number;
  /** The pause menu's highlighted line; undefined while it is closed. */
  menu?: number | undefined;
  page: number;
};
type Game = {
  /** The scenery runs by itself while no menu is open. */
  runs?: boolean;
  /** The hero dies after so long in play; the pause menu stops that clock. */
  roundMs?: number;
  controls: Record<string, (world: World) => void>;
  /** Whether the game reports its state, as one made with the SDK does. */
  reports?: boolean;
  browser?: 'chromium' | 'webkit';
  /** The controls are places in the picture of a game that takes the mouse itself. */
  places?: boolean;
};

const pause = (world: World) => void (world.menu = world.menu === undefined ? 0 : undefined);
/** In the pause menu a direction moves the highlight; in play it does nothing. */
const deafMove = (world: World) => {
  if (world.menu !== undefined) world.menu = (world.menu + 1) % 4;
};

/** The control set is the one of play all the time: also in the pause menu. */
function player({ controls, reports, runs, places, roundMs = Infinity, browser = 'chromium' }: Game) {
  let world: World = { hero: 0, page: 0 };
  let played = 0;
  const wait = async (ms: number) => {
    clock += ms;
    if (world.menu === undefined) played += ms;
    if (runs && world.menu === undefined) world.page += ms / 100;
  };
  const picture = () =>
    Array.from({ length: CELLS }, (_, cell) => {
      if (world.menu !== undefined && cell >= 600)
        return cell - 600 >= world.menu * 30 && cell - 600 < world.menu * 30 + 30 ? 250 : 20;
      if (cell >= world.hero && cell < world.hero + 20) return 200;
      return cell >= 300 ? 60 + ((cell * 7 + Math.floor(world.page) * 53) % 90) : 100;
    });
  return {
    item: { id: 'keyboard', way: 'keyboard', browser, width: 1440, height: 900 },
    plan: {},
    page: {
      waitForTimeout: wait,
      evaluate: async (ask: unknown) => {
        if (String(ask).includes('ControlSets')) return ['gameplay'];
        return reports ? { tick: clock, state: structuredClone(world) } : undefined;
      },
    },
    hand: {
      tries: () =>
        Object.entries(controls).map(([name, act]) => ({
          name,
          ...(places ? { place: true } : {}),
          press: async (atLeast = 0) => {
            await wait(Math.max(500, atLeast));
            act(world);
            return true;
          },
        })),
      closers: () => [],
    },
    titleSet: 'none',
    async watch(ms: number) {
      const grids: number[][] = [];
      const until = clock + ms;
      do {
        if (grids.length) await wait(150);
        await wait(40);
        grids.push(picture());
      } while (clock < until);
      return grids;
    },
    inPlay: async () => played < roundMs,
    titleBack: async () => played >= roundMs,
    async again() {
      await wait(5_000);
      played = 0;
      world = { hero: 0, page: 0 };
    },
    doing: () => undefined,
    away: () => undefined,
  };
}

async function verdict(game: Game): Promise<string> {
  const play = new InputPlay(player(game) as unknown as ConstructorParameters<typeof InputPlay>[0]);
  return play.play().then(
    (moved) => `pass: ${moved}`,
    (error: Error) => `${error instanceof GameFault ? 'fail' : 'inconclusive'}: ${error.message}`,
  );
}

const walk = (world: World) => void (world.hero = (world.hero + 40) % 200);

describe('a pause menu with the controls of play', () => {
  beforeEach(() => {
    clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  /* Both ways of judging: the picture, and the state of a game that reports one. */
  it.each([
    ['from its picture', {}],
    ['from its state', { reports: true }],
    ['in WebKit, where one press is enough', { browser: 'webkit' as const }],
  ])('is no play, judged %s', async (_how, more) => {
    const controls = { 'move.right': deafMove, look: pause, 'move.left': deafMove };
    expect(await verdict({ controls, ...more })).toMatch(/^fail: .*"look" only opened a screen/u);
  });

  it.each([5_000, 8_000, 14_000])('is no play where a hero left alone dies after %d ms', async (roundMs) => {
    const controls = { 'move.right': deafMove, look: pause, 'move.left': deafMove };
    expect(await verdict({ controls, roundMs })).toMatch(/^(?:fail|inconclusive): /u);
    expect(await verdict({ controls, roundMs, browser: 'webkit' })).toMatch(/^(?:fail|inconclusive): /u);
  });

  it('is no play where the scenery runs by itself and the menu stops it', async () => {
    const controls = { 'move.right': deafMove, look: pause };
    expect(await verdict({ controls, runs: true })).toMatch(/^fail: .*"look" only opened a screen/u);
  });

  it('is no play when the button that opened it does not close it', async () => {
    const open = (world: World) => void (world.menu ??= 0);
    expect(await verdict({ controls: { 'move.right': deafMove, look: open } })).toMatch(/^fail: /u);
  });

  it.each([{}, { reports: true }])('does not hide that the game can be played: %o', async (more) => {
    const controls = {
      look: pause,
      'move.right': (world: World) => (world.menu === undefined ? walk : deafMove)(world),
    };
    expect(await verdict({ controls, ...more })).toMatch(/^pass: move\.right/u);
  });

  /* Each press of its only button is another picture: more of the same press goes on, as no menu does. */
  it('still passes a button that changes the whole picture each time', async () => {
    const next = (world: World) => void (world.page += 1);
    expect(await verdict({ controls: { confirm: next } })).toMatch(/^pass: confirm/u);
  });

  /* A story types its page out: the second press only completes it, and the third turns to the next. */
  it('still passes a button that turns a page every other time', async () => {
    let presses = 0;
    const turn = (world: World) => void (world.page = Math.ceil((presses += 1) / 2));
    expect(await verdict({ controls: { confirm: turn } })).toMatch(/^pass: confirm/u);
  });

  /* The camera follows the hero, who stands at the wall after one press. */
  it('still passes a direction that ends at a wall', async () => {
    const to = (page: number) => (world: World) => void (world.page = page);
    expect(await verdict({ controls: { 'move.right': to(1), 'move.left': to(0) } })).toMatch(/^pass: /u);
    /* As does a hero who walks to the mouse, and is there. */
    expect(await verdict({ controls: { 'on the right': to(1), 'on the left': to(0) }, places: true })).toMatch(
      /^pass: /u,
    );
  });
});
