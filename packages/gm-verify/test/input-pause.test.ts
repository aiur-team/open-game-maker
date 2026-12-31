import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputPlay } from '../app-capture/input-play.js';
import { GameFault } from '../app-capture/play-terms.js';

const CELLS = 1_000;
let clock = 0;

/** What a control does to the picture and to the state the game reports. */
type World = {
  hero: number;
  /** The pause menu's highlighted line; undefined while it is closed. */
  menu?: number | undefined;
  /** The page of a prompt or a list the game draws over its lower part, all in one place; undefined while none is open. */
  prompt?: number | undefined;
  page: number;
  /** In a dungeon, which is far brighter. */
  dungeon?: boolean;
};
type Game = {
  /** The scenery runs by itself while no menu or prompt is open. */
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
    if (runs && world.menu === undefined && world.prompt === undefined) world.page += ms / 100;
  };
  const picture = () =>
    Array.from({ length: CELLS }, (_, cell) => {
      if (world.menu !== undefined && cell >= 600)
        return cell - 600 >= world.menu * 30 && cell - 600 < world.menu * 30 + 30 ? 250 : 20;
      /* The words of a prompt fill little of its box: another page is a small change. */
      if (world.prompt !== undefined && cell >= 600)
        return cell < 660 && (cell * 7 + world.prompt * 5) % 11 < 5 ? 250 : 20;
      if (cell >= world.hero && cell < world.hero + 20) return 200;
      const light = (cell * 7 + Math.floor(world.page) * 53) % 90;
      return cell < 300 ? 100 : world.dungeon ? 210 + light / 2 : 60 + light;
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
          press: async (atLeast = 0, before?: () => Promise<void>) => {
            await before?.();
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
    goOn: async () => false,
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

/** Each press of A: the hero's turn opens "A: NEXT  B: SKIP", whose pages follow one another before play goes on. */
const next = (pages: number) => (world: World) => {
  const page = (world.prompt ?? -1) + 1;
  world.prompt = page < pages ? page : undefined;
};
/** "A: FIGHT": the press it asks for closes it, and the fight is another picture. */
const fight = (world: World) => {
  if (world.prompt === undefined) world.prompt = 0;
  else {
    world.prompt = undefined;
    world.page += 4;
  }
};
/** The same where a fight only leaves a small mark in a picture that otherwise stands still. */
const strike = (world: World) => {
  if (world.prompt === undefined) world.prompt = 0;
  else {
    world.prompt = undefined;
    walk(world);
  }
};
const nothing = () => undefined;

describe("a game's own prompt that names a button", () => {
  beforeEach(() => {
    clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  const games: [string, Partial<Game>][] = [
    ['a still game', {}],
    ['a game whose scenery stops for it', { runs: true }],
    ['a game that reports its state', { reports: true }],
    ['WebKit', { browser: 'webkit' }],
  ];

  it.each(games)('"A: NEXT  B: SKIP" is play in %s', async (_where, more) => {
    const skip = (world: World) => void (world.prompt = undefined);
    expect(await verdict({ controls: { 'move.right': nothing, a: next(3), b: skip }, ...more })).toMatch(/^pass: a/u);
    expect(await verdict({ controls: { 'move.right': nothing, a: next(2), b: skip }, ...more })).toMatch(/^pass: a/u);
  });

  /* A controller has fifteen controls to go through, and no time to come round to the one that answered. */
  it('goes on in a prompt with the button that answered, before all the others', async () => {
    const dead = Array.from({ length: 14 }, (_, index) => [`button ${index}`, nothing] as const);
    const controls = { ...Object.fromEntries(dead.slice(0, 4)), south: next(2), ...Object.fromEntries(dead.slice(4)) };
    expect(await verdict({ controls })).toBe('pass: south');
  });

  it.each(games.filter(([, { runs }]) => !runs))('"A: FIGHT" is play in %s', async (_where, more) => {
    expect(await verdict({ controls: { 'move.right': nothing, a: fight }, ...more })).toMatch(/^pass: a/u);
    expect(await verdict({ controls: { 'move.right': nothing, a: strike }, ...more })).toMatch(/^pass: a/u);
  });

  /* The fight has a picture that moves, and A does not bring the prompt back in it. */
  it('"A: ENTER DUNGEON" is play where the scenery stops for it', async () => {
    const enter = (world: World) => {
      if (world.dungeon) walk(world);
      else if (world.prompt === undefined) world.prompt = 0;
      else {
        world.prompt = undefined;
        world.dungeon = true;
      }
    };
    expect(await verdict({ controls: { 'move.right': nothing, a: enter }, runs: true })).toMatch(/^pass: a/u);
  });

  it.each(games)('a list of several controls is no play in %s', async (_where, more) => {
    const stays = (world: World) => void (world.prompt ??= 0);
    for (const a of [stays, next(1)])
      expect(await verdict({ controls: { 'move.right': nothing, a }, ...more })).toMatch(
        /^fail: .*"a" only opened a screen/u,
      );
  });

  it.each(games)('pages that a help button opens and turns are no play in %s', async (_where, more) => {
    expect(await verdict({ controls: { 'move.right': nothing, 'help (KeyH)': next(3) }, ...more })).toMatch(
      /^fail: .*"help \(KeyH\)" only opened a screen/u,
    );
  });

  it('a line that the button only switches on and off is no play', async () => {
    const toggle = (world: World) => void (world.prompt = world.prompt === undefined ? 0 : 1 - world.prompt);
    expect(await verdict({ controls: { 'move.right': nothing, a: toggle } })).toMatch(/^fail: /u);
  });

  it('a prompt that never answers the mouse stays a fail', async () => {
    const asks = (world: World) => void (world.prompt ??= 0);
    for (const places of [false, true])
      expect(
        await verdict({ controls: { 'on the right': asks, 'on the left': places ? asks : nothing }, places }),
      ).toMatch(/^fail: /u);
  });
});
