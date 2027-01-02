import { describe, expect, it } from 'vitest';
import { InputPlay } from '../app-capture/input-play.js';
import { GameFault, LONGEST_PLAY_MS } from '../app-capture/play-terms.js';
import { clock, fakePlayer, inVirtualClock, repeated, verdict, type Game } from './input-play-fixture.js';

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

  /* Each of these passed while presses and waits took turns, or while four answers in a row were enough (#4813). */
  it('never passes it on another stream of chance either', async () => {
    const dead = { burst: 250, gapMs: 1_500, roundMs: 5_000, restartMs: 12_000, answer: 0 };
    const passes: string[] = [];
    const leaked = [
      [16, 1],
      [117, 2],
      [178, 0],
      [357, 2],
      [414, 0],
      [1_039, 2],
      [1_221, 0],
      [3_382, 0],
    ] as const;
    const more = Array.from({ length: 400 }, (_, index) => [5_000 + index, index % 4] as const);
    for (const [seed, shift] of [...leaked, ...more]) {
      const result = await verdict(seed, { ...dead, shift });
      if (result.startsWith('pass')) passes.push(`seed ${seed}, shift ${shift}: ${result}`);
    }
    expect(passes).toEqual([]);
  }, 30_000);

  it('passes a control that answers every time where the first round, left alone, ends in 5 s and the picture moves by itself', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 20; seed += 1)
      results.push(
        await repeated(seed, {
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

  it('does not count the time a round takes to start again against the time for presses', async () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1)
      results.push(
        await repeated(seed, {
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

describe("rounds that end in the app's text box", () => {
  inVirtualClock();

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

  /* Real case: the hero falls four seconds into each round, and the button pressed last was blamed for it. */
  it("blames no button where every round is over after 4 s in the app's text box", async () => {
    for (let seed = 1; seed <= 20; seed += 1)
      for (const answer of [0, 150]) {
        const game = { burst: 20, gapMs: 1_500, roundMs: 4_000, restartMs: 5_000, answer, textBox: 'round' as const };
        expect(await verdict(seed, { ...game, state: true })).not.toMatch(/^fail/u);
      }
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

  /* Up to 89 of 100 good games were failed here: the picture alone can't tell them from dead ones. */
  it.each([
    ['rounds are short', { burst: 200, roundMs: 12_000 }],
    ['the picture moves all the time', { burst: 250, gapMs: 300, roundMs: 3_600_000 }],
  ])('neither fails a good game nor passes a dead one by its picture where %s', async (_when, game) => {
    for (let seed = 1; seed <= 20; seed += 1)
      for (const answer of [0, 150]) {
        const result = await verdict(seed, { gapMs: 1_500, restartMs: 8_000, ...game, answer });
        expect(result).toMatch(answer ? /^(?:pass|inconclusive)/u : /^inconclusive/u);
      }
  });
});

describe('the on-screen controls of rounds that are over after 5 s', () => {
  inVirtualClock();
  /** The game shows other controls once a round is over; `slowMs` is what each look takes. */
  const look = (slowMs: number, inPlay: string[]) => {
    const player = fakePlayer(1, { burst: 0, gapMs: 1_000, roundMs: 5_000, restartMs: 12_000, answer: 0 });
    const page = {
      ...player.page,
      locator: () => ({
        evaluateAll: async () => {
          await player.page.waitForTimeout(slowMs);
          return (await player.inPlay()) ? inPlay : ['move', 'a', 'b'];
        },
      }),
    };
    const sets = { gameplay: { stick: 'move', buttons: [{ action: 'a' }, { action: 'b' }, { action: 'l' }] } };
    const hand = { ...player.hand, showControls: async () => undefined };
    const play = new InputPlay(
      { ...player, page, hand, plan: { ...player.plan, sets } } as unknown as ConstructorParameters<
        typeof InputPlay
      >[0],
      LONGEST_PLAY_MS,
    );
    return play.controlsShown().catch((error: Error) => error);
  };

  it('are read in play', async () => {
    expect(await look(500, ['move', 'a', 'b', 'l'])).toBe('gameplay');
  });

  it('fail the game where one is missing in play', async () => {
    expect(await look(500, ['move', 'a', 'b'])).toBeInstanceOf(GameFault);
  });

  /* Real case: WebKit was so slow that each look came after the round, and a good game was blamed for its menu's buttons. */
  it('never fail the game for the buttons that show once a round is over', async () => {
    const result = await look(6_000, ['move', 'a', 'b', 'l']);
    expect(result).toBeInstanceOf(Error);
    expect(result).not.toBeInstanceOf(GameFault);
  });
});

describe('a turn-based game that stands still until a press', () => {
  inVirtualClock();
  const board = { burst: 0, gapMs: 1_000, roundMs: 3_600_000, restartMs: 12_000 };

  /* Real case: the figure goes three squares, stands at a wall, and the same button does nothing any more. */
  it('passes controls that each answer only a few times in a row', async () => {
    for (const squares of [1, 2, 3])
      for (let seed = 1; seed <= 10; seed += 1)
        expect(await verdict(seed, { ...board, answer: 100, squares }), `${squares} squares`).toMatch(/^pass/u);
  });

  /* Real case: in 1 of 21 waits a single cell of the picture changed, and a good game failed. */
  it('passes them also where the picture stirs a little now and then', async () => {
    for (let seed = 1; seed <= 20; seed += 1)
      expect(
        await verdict(seed, { ...board, burst: 3, gapMs: 20_000, answer: 100, squares: 2 }),
        `seed ${seed}`,
      ).toMatch(/^pass/u);
  });

  /* Real case: the first steps changed a hundred cells, all later ones 4 to 7, and every wait none. A good game failed. */
  it('passes them also where most answers are too small for one of them to count', async () => {
    for (let seed = 1; seed <= 20; seed += 1)
      expect(await verdict(seed, { ...board, answer: 100, later: 6, squares: 2 }), `seed ${seed}`).toMatch(/^pass/u);
  });

  it('never passes dead controls where the picture stirs now and then by itself', async () => {
    const passes: string[] = [];
    for (const burst of [6, 120])
      for (const gapMs of [3_000, 10_000, 30_000])
        for (let seed = 1; seed <= 100; seed += 1) {
          const result = await verdict(seed, { ...board, burst, gapMs, answer: 0 });
          if (result.startsWith('pass')) passes.push(`${burst} cells, ${gapMs} ms, seed ${seed}: ${result}`);
        }
    expect(passes).toEqual([]);
  }, 30_000);
});

describe('a game of falling pieces, too small in the picture to tell', () => {
  inVirtualClock();
  const pieces = { burst: 0, gapMs: 300, roundMs: 3_600_000, restartMs: 12_000, state: true, pieces: true };
  const played = async (game: Partial<Game>) => {
    const results: string[] = [];
    for (let seed = 1; seed <= 40; seed += 1) {
      const result = await verdict(seed, { ...pieces, answer: 5, ...game });
      results.push(clock > 270_000 ? `not done after ${clock} ms` : result);
    }
    return results;
  };
  const count = (results: string[], start: string) => results.filter((result) => result.startsWith(start)).length;

  /* Real case: each question for the state had the app put its whole recording together, so every look before a press
     grew longer, until a piece landed in nearly all of them. Four checks of one good build ended without a result. */
  it('passes a live control although the recording of the round grows with every second', async () => {
    expect(count(await played({ recordingMs: 4 }), 'pass')).toBeGreaterThanOrEqual(36);
  });

  it('passes a live control where the state itself takes a quarter of a second', async () => {
    expect(count(await played({ stateMs: 250 }), 'pass')).toBeGreaterThanOrEqual(36);
  });

  /* Real case: under load the press of a button took up to 2.9 s instead of 0.5, and a piece landed in half of the looks. */
  it('passes a live control where the hand takes 2 s to find each button', async () => {
    expect(count(await played({ stateMs: 100, findMs: 2_000 }), 'pass')).toBeGreaterThanOrEqual(38);
  });

  it('never blames the game where the host is too slow to tell', async () => {
    expect(count(await played({ stateMs: 1_000 }), 'fail')).toBe(0);
  });

  it('fails dead controls before the time of a check is over', async () => {
    expect(count(await played({ answer: 0 }), 'fail')).toBe(40);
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

describe('a hero who dies within seconds, in a game that reports where he stands', () => {
  inVirtualClock();
  /* Nothing but the stick answers, and his health falls by itself: too little for the other proofs. */
  const fight: Game = { burst: 40, gapMs: 600, roundMs: 4_000, restartMs: 12_000, answer: 0, state: true };

  it('passes the stick that he follows from life to life', async () => {
    for (let seed = 1; seed <= 20; seed += 1)
      expect(await verdict(seed, { ...fight, hero: 'follows' })).toMatch(/^pass: move\.right and move\.left/);
  });
  it.each(['dead', 'drifts'] as const)('fails a stick that he does not follow (%s)', async (hero) => {
    for (let seed = 1; seed <= 50; seed += 1)
      expect(await verdict(seed, { ...fight, hero })).toMatch(/^fail: the hero did not follow/);
  });
});

describe('a hero who lives for minutes, in a game that reports where he stands', () => {
  inVirtualClock();
  const long: Game = { burst: 40, gapMs: 600, roundMs: 1_000_000, restartMs: 12_000, answer: 0, state: true };

  it.each([undefined, 'webkit'] as const)(
    'fails a stick that never moves him, though he turns (%s)',
    async (browser) => {
      for (let seed = 1; seed <= 20; seed += 1)
        for (const hero of ['dead', 'turns', 'thrown'] as const)
          /* A button that works says nothing about the stick. */
          for (const answer of [0, 150])
            expect(await verdict(seed, { ...long, browser, hero, answer })).toMatch(
              /^fail: the hero stayed on one spot/,
            );
    },
  );
  it('passes the stick once he is free, as after a talk', async () => {
    for (let seed = 1; seed <= 20; seed += 1)
      expect(await verdict(seed, { ...long, hero: 'held' })).toMatch(/^pass: move\.right and move\.left/);
  });
  it.each(['climbs', 'caught'] as const)(
    'blames no stick of a hero who gets nowhere with it for a reason (%s)',
    async (hero) => {
      for (let seed = 1; seed <= 20; seed += 1)
        expect(await verdict(seed, { ...long, hero })).not.toContain('stayed on one spot');
    },
  );
  it.each([undefined, 'webkit'] as const)(
    'takes no picture for a proof of a stick that he does not follow (%s)',
    async (browser) => {
      for (let seed = 1; seed <= 20; seed += 1)
        expect(await verdict(seed, { ...long, browser, hero: 'drifts' })).not.toMatch(/^pass: move\.(?:left|right)/);
    },
  );
});

describe('a match of minutes in which a pair falls', () => {
  inVirtualClock();
  const match: Game = {
    burst: 200,
    gapMs: 300,
    roundMs: 80_000,
    restartMs: 6_000,
    answer: 0,
    state: true,
    pieces: true,
  };

  it('passes the stick that moves the pair, within one round', async () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      expect(await verdict(seed, { ...match, steers: true })).toMatch(
        /^pass: move\.right and move\.left \(in \d+ of 20/,
      );
      expect(clock).toBeLessThan(80_000);
    }
  });
  it('never passes a dead one', async () => {
    for (let seed = 1; seed <= 20; seed += 1) expect(await verdict(seed, match)).not.toMatch(/^pass/);
  });
});
