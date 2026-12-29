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
};

let clock = 0;

/** A game in a virtual clock: its picture moves by itself in bursts, its rounds end, its controls answer or not. */
function fakePlayer(seed: number, game: Game) {
  const rand = random(seed);
  const grid = Array.from({ length: CELLS }, () => Math.floor(rand() * 256));
  let nextBurst = 0;
  let roundEnd = clock + game.roundMs;
  /* Mostly short gaps, now and then a long one: the motion comes in uneven bursts. */
  const gap = () => (rand() < 0.7 ? rand() * game.gapMs : game.gapMs + rand() * game.gapMs * 3);
  const advance = (to: number) => {
    while (nextBurst <= to) {
      const cells = Math.floor(rand() * game.burst);
      for (let i = 0; i < cells; i += 1) grid[Math.floor(rand() * CELLS)] = Math.floor(rand() * 256);
      nextBurst += gap();
    }
    clock = to;
  };
  const wait = async (ms: number) => advance(clock + ms);
  const inPlay = async () => clock < roundEnd;
  const press = async (atLeast?: number) => {
    await wait(Math.max(atLeast ?? 0, 200));
    if (game.answer && clock < roundEnd) {
      for (let i = 0; i < game.answer; i += 1) grid[i] = (grid[i]! + 90) % 256;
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
          : game.textBox === 'stick' && name.startsWith('move.')
            ? endsRound
            : async (atLeast?: number) => (await wait(Math.max(atLeast ?? 0, 200)), true),
    }));
  const textBox = async () => Boolean(game.textBox) && clock >= roundEnd && !box;
  return {
    item: { id: 'touch-phone-chromium', way: 'touch', browser: 'chromium', width: 390, height: 844 },
    plan: {},
    page: {
      waitForTimeout: wait,
      evaluate: async (ask: unknown) => (String(ask).includes('ControlSets') ? ['gameplay'] : undefined),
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

describe('play in gm qa inputs', () => {
  beforeEach(() => {
    clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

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
