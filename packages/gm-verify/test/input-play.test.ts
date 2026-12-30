import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameFault, InputPlay } from '../app-capture/input-play.js';

/** A seeded random number in [0, 1). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELLS = 600;

type Game = {
  /** Cells one burst of the game's own motion changes, at most. */
  burst: number;
  /** Mean time between bursts; the gaps are uneven. */
  gapMs: number;
  roundMs: number;
  /** How long the next round takes to start. */
  restartMs: number;
  /** Cells the live control changes for good with each press, each time to another picture; 0 for dead controls. */
  answer: number;
  /** How long the rounds after the first last: the way back into play may press the controls, as it fights. */
  laterRoundMs?: number;
  /** How long one picture takes to capture: a slow host takes long. */
  frameMs?: number;
  /** The app's text box ends each round, as for a name; with `stick`, a press of the stick ends it at once. */
  textBox?: 'round' | 'stick';
  /** So many of the game's own cards open a round under the controls of play, where the way into play missed them (1 round
      in 5); only "b", a button of that way, turns one, and that changes much of the picture. */
  cards?: number;
  /** Cells the end of a round changes in its last 800 ms, as a fade. */
  endFade?: number;
  /** The game reports its state: the live control moves `x`, and `hp` falls by itself. */
  state?: boolean;
};

let clock = 0;

/** A game in a virtual clock: its picture moves by itself in bursts, its rounds end, its controls answer or not. */
function fakePlayer(seed: number, game: Game) {
  const rand = random(seed);
  const grid = Array.from({ length: CELLS }, () => Math.floor(rand() * 256));
  let nextBurst = 0;
  let roundEnd = clock + game.roundMs;
  let [cards, faded] = [game.cards ?? 0, false];
  const state = { x: 0, hp: 100 };
  const scramble = (cells: number) => {
    for (let i = 0; i < cells; i += 1) grid[Math.floor(rand() * CELLS)] = Math.floor(rand() * 256);
  };
  /* Mostly short gaps, now and then a long one: the motion comes in uneven bursts. */
  const gap = () => (rand() < 0.7 ? rand() * game.gapMs : game.gapMs + rand() * game.gapMs * 3);
  const advance = (to: number) => {
    while (nextBurst <= to) {
      /* A card stands still; play moves, and its state lives. */
      if (!cards) scramble(Math.floor(rand() * game.burst));
      if (!cards && rand() < 0.5) state.hp -= 1;
      nextBurst += gap();
    }
    clock = to;
    if (game.endFade && !faded && clock >= roundEnd - 800) {
      faded = true;
      scramble(game.endFade);
    }
  };
  const wait = async (ms: number) => advance(clock + ms);
  const inPlay = async () => clock < roundEnd;
  const press = async (atLeast?: number) => {
    await wait(Math.max(atLeast ?? 0, 200));
    if (game.answer && clock < roundEnd && !cards) {
      for (let i = 0; i < game.answer; i += 1) grid[i] = (grid[i]! + 90) % 256;
      state.x += 1;
    }
    return true;
  };
  /* The button of the way into play: it turns the game's own cards, and does nothing in play. */
  const turn = async (atLeast?: number) => {
    await wait(Math.max(atLeast ?? 0, 200));
    if (cards && clock < roundEnd) {
      cards -= 1;
      scramble(300);
    }
    return true;
  };
  let box = false;
  const endsRound = async (atLeast?: number) => {
    await wait(Math.max(atLeast ?? 0, 200));
    roundEnd = Math.min(roundEnd, clock);
    return true;
  };
  const tries = () =>
    ['move.left', 'move.right', 'a', 'b'].map((name) => ({
      name,
      press:
        name === 'a'
          ? press
          : name === 'b'
            ? turn
            : game.textBox === 'stick' && name.startsWith('move.')
              ? endsRound
              : async (atLeast?: number) => (await wait(Math.max(atLeast ?? 0, 200)), true),
    }));
  const textBox = async () => Boolean(game.textBox) && clock >= roundEnd && !box;
  return {
    item: { id: 'touch-phone-chromium', way: 'touch', browser: 'chromium', width: 390, height: 844 },
    plan: { then: ['host:b'], keys: [], pad: [] },
    page: {
      waitForTimeout: wait,
      evaluate: async (ask: unknown) => {
        if (String(ask).includes('ControlSets')) return ['gameplay'];
        await wait(30);
        return game.state && String(ask).includes('captureReplay')
          ? { tick: Math.floor(clock / 16), state: { ...state } }
          : undefined;
      },
    },
    hand: { tries, closers: () => [], textBox, uncover: async () => (box = await textBox()) },
    titleSet: 'gameplay',
    async watch(ms: number) {
      const grids: number[][] = [];
      const until = clock + ms;
      do {
        if (grids.length) await wait(150);
        await wait(game.frameMs ?? 40);
        grids.push([...grid]);
      } while (clock < until);
      return grids;
    },
    inPlay,
    titleBack: async () => !(await inPlay()),
    async again() {
      await wait(game.restartMs);
      box = false;
      roundEnd = clock + (game.laterRoundMs ?? game.roundMs);
      [cards, faded, state.hp] = [game.cards && rand() < 0.2 ? game.cards : 0, false, 100];
    },
    doing: () => undefined,
    away: () => undefined,
  };
}

async function verdict(seed: number, game: Game): Promise<string> {
  clock = 0;
  const play = new InputPlay(fakePlayer(seed, game) as unknown as ConstructorParameters<typeof InputPlay>[0]);
  return play.play().then(
    (moved) => `pass: ${moved}`,
    (error: Error) => `${error instanceof GameFault ? 'fail' : 'inconclusive'}: ${error.message}`,
  );
}

/** Runs the play of each test in the virtual clock, quietly. */
function inVirtualClock(): void {
  beforeEach(() => {
    clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());
}

describe('play in gm qa inputs', () => {
  inVirtualClock();

  it('never passes a game that moves by itself in uneven bursts, with rounds of 5 s and dead controls', async () => {
    const passes: string[] = [];
    for (let seed = 1; seed <= 200; seed += 1) {
      const result = await verdict(seed, { burst: 250, gapMs: 1_500, roundMs: 5_000, restartMs: 12_000, answer: 0 });
      if (result.startsWith('pass')) passes.push(`seed ${seed}: ${result}`);
    }
    expect(passes).toEqual([]);
  });

  it('passes a control that answers every time where the first round, left alone, ends in 5 s and the picture moves by itself', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 20; seed += 1)
      results.push(
        await verdict(seed, {
          burst: 100,
          gapMs: 1_500,
          roundMs: 5_000,
          laterRoundMs: 25_000,
          restartMs: 12_000,
          answer: 150,
        }),
      );
    expect(results.filter((result) => !result.startsWith('pass'))).toEqual([]);
  });

  it('passes a control that stands out in rounds of 5 s', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 20; seed += 1)
      results.push(await verdict(seed, { burst: 20, gapMs: 1_500, roundMs: 5_000, restartMs: 12_000, answer: 150 }));
    expect(results.filter((result) => !result.startsWith('pass'))).toEqual([]);
  });

  it('passes a control that stands out in rounds of 4 s on a slow host', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 20; seed += 1)
      results.push(
        await verdict(seed, { burst: 20, gapMs: 1_500, roundMs: 4_000, restartMs: 3_000, answer: 150, frameMs: 400 }),
      );
    expect(results.filter((result) => !result.startsWith('pass'))).toEqual([]);
  });

  it("passes a live control where each round ends by itself in the app's text box", async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1)
      results.push(
        await verdict(seed, {
          burst: 20,
          gapMs: 1_500,
          roundMs: 8_000,
          restartMs: 5_000,
          answer: 150,
          textBox: 'round',
        }),
      );
    expect(results.filter((result) => !result.startsWith('pass'))).toEqual([]);
  });

  it("fails a stick whose every press ends the round in the app's text box", async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1)
      results.push(
        await verdict(seed, {
          burst: 20,
          gapMs: 1_500,
          roundMs: 60_000,
          restartMs: 5_000,
          answer: 0,
          textBox: 'stick',
        }),
      );
    expect(results.filter((result) => !/^fail: "move\.(left|right)" ends the round/.test(result))).toEqual([]);
  });

  it('does not count the time a round takes to start again against the time for presses', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1)
      results.push(
        await verdict(seed, {
          burst: 100,
          gapMs: 1_500,
          roundMs: 5_000,
          laterRoundMs: 25_000,
          restartMs: 40_000,
          answer: 150,
        }),
      );
    expect(results.filter((result) => !result.startsWith('pass'))).toEqual([]);
  });
});

describe('brief rounds that open with cards and end in a fade (#4791)', () => {
  inVirtualClock();
  const brief = { burst: 20, gapMs: 1_500, roundMs: 5_000, restartMs: 12_000, endFade: 400 };
  const never = async (game: Game, seeds: number) => {
    const passes: string[] = [];
    for (let seed = 1; seed <= seeds; seed += 1) {
      const result = await verdict(seed, game);
      if (result.startsWith('pass')) passes.push(`seed ${seed}: ${result}`);
    }
    return passes;
  };

  it('never passes dead controls where each round ends in a fade', async () => {
    expect(await never({ ...brief, answer: 0 }, 50)).toEqual([]);
  });

  it('never passes dead controls where each round opens with cards that a button of the way into play turns', async () => {
    expect(await never({ ...brief, answer: 0, cards: 2 }, 50)).toEqual([]);
  });

  it('never passes dead controls of a game that reports its state, where rounds are brief', async () => {
    expect(await never({ ...brief, answer: 0, state: true }, 50)).toEqual([]);
    expect(await never({ ...brief, answer: 0, state: true, cards: 2 }, 30)).toEqual([]);
  });

  it('passes a live control by its state where the picture moves too much to tell, in brief rounds', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1)
      results.push(await verdict(seed, { ...brief, burst: 250, answer: 150, state: true }));
    expect(results.filter((result) => !result.startsWith('pass'))).toEqual([]);
  });

  it('never refuses a live control where rounds may open with cards that a button of the way into play turns', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1) results.push(await verdict(seed, { ...brief, answer: 150, cards: 2 }));
    expect(results.filter((result) => result.startsWith('fail'))).toEqual([]);
    expect(results.filter((result) => result.startsWith('pass')).length).toBeGreaterThanOrEqual(8);
  });
});
