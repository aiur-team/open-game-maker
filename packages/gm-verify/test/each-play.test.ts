import { describe, expect, it } from 'vitest';
import { settled } from '../app-capture/play-terms.js';
import { clock, inVirtualClock, type Game } from './input-play-fixture.js';
import { padRepeated, padVerdict, type Pad } from './each-play-fixture.js';

const alive: Pad = { 'move.left': 'answers', 'move.right': 'answers', a: 'answers', b: 'answers' };
/** A game that lives, and says so in its state or only in its picture. */
const long: Game = { burst: 20, gapMs: 1_500, roundMs: 3_600_000, restartMs: 12_000, answer: 0 };
const lives: Game = { ...long, state: true };
const brief: Game = { ...long, roundMs: 5_000 };
const proves = (names: string) => `pass: each control by itself changed the game: ${names}`;

describe('each control by itself (#4896)', () => {
  inVirtualClock();

  it.each([
    ['by its state', lives],
    ['by a picture that stands still', { ...long, burst: 0 }],
  ])('passes a game whose controls all answer, and fails it for each one that is dead (%s)', async (_how, game) => {
    for (let seed = 1; seed <= 10; seed += 1) {
      expect(await padVerdict(seed, game, alive)).toBe(proves('move.left, move.right, a, b'));
      for (const name of Object.keys(alive))
        expect(await padRepeated(seed, game, { ...alive, [name]: 'nothing' })).toContain(
          `fail: "${name}" did nothing: make it work, or say when in inputs.doesNothing`,
        );
    }
  });

  it('names every dead control', async () => {
    expect(await padVerdict(1, lives, { ...alive, a: 'nothing', b: 'nothing' })).toMatch(
      /^fail: "a", "b" did nothing/u,
    );
  });

  it('proves a game with sixteen controls within the time of one play', async () => {
    const many = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [`c${index}`, 'answers' as const]));
    for (let seed = 1; seed <= 5; seed += 1) {
      expect(await padVerdict(seed, lives, many)).toMatch(/^pass/u);
      expect(clock).toBeLessThan(240_000);
    }
  });

  it('names what it had no time for where there are too many controls', async () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`c${index}`, 'answers' as const]));
    expect(await padVerdict(1, lives, many)).toMatch(/^inconclusive: no result for "c\d+".*: the time ran out/u);
  });

  it('takes a button that leads out of play for one that works', async () => {
    for (let seed = 1; seed <= 5; seed += 1)
      expect(await padVerdict(seed, lives, { ...alive, pause: 'leaves' })).toBe(
        proves('move.left, move.right, a, b, pause'),
      );
  });

  it('proves a button that takes no press while it cools down', async () => {
    for (let seed = 1; seed <= 10; seed += 1)
      expect(await padVerdict(seed, lives, { ...alive, b: 'cools' })).toBe(proves('move.left, move.right, a, b'));
  });

  it('proves a jump that is over soon after the button is let go', async () => {
    for (let seed = 1; seed <= 10; seed += 1)
      expect(await padVerdict(seed, lives, { ...alive, b: 'hops' })).toBe(proves('move.left, move.right, a, b'));
  });

  it('fails a button that is on the screen and cannot be pressed, and one that is never there', async () => {
    expect(await padVerdict(1, lives, { ...alive, b: 'covered' })).toMatch(/^fail: "b" cannot be pressed in play/u);
    expect(await padVerdict(1, lives, { ...alive, b: 'absent' })).toBe(
      'fail: "b" never came on the screen in play: say in inputs.doesNothing how to get to it',
    );
  });
});

it('waits for the scene that opens a round on a player that keeps its own page', async () => {
  class Player {
    looks = 0;
    async inPlay() {
      return this.looks >= 0;
    }
    async watch() {
      this.looks += 1;
      return [[0, 0, 0]];
    }
  }
  const player = new Player();
  await settled(player as unknown as Parameters<typeof settled>[0], 10, Date.now() + 5_000);
  expect(player.looks).toBe(2);
});

describe('each control in rounds of 4 to 5 s (#4813)', () => {
  inVirtualClock();

  it.each([
    ['5 s', brief],
    ['4 s on a slow host', { ...brief, roundMs: 4_000, restartMs: 3_000, frameMs: 400 }],
    ['5 s with a state', { ...brief, state: true }],
  ])('passes a game whose controls all answer, in rounds of %s', async (_rounds, game) => {
    const results: string[] = [];
    for (let seed = 1; seed <= 10; seed += 1) results.push(await padRepeated(seed, game, alive));
    expect(results.filter((result) => result.startsWith('fail'))).toEqual([]);
    /* On a slow host one in ten may need another run. */
    expect(results.filter((result) => result.startsWith('pass')).length).toBeGreaterThanOrEqual(9);
  });

  it('proves a button that leads out of play there', async () => {
    const results: string[] = [];
    for (const roundMs of [5_000, 10_000, 14_000])
      for (let seed = 1; seed <= 10; seed += 1)
        results.push(await padRepeated(seed, { ...brief, roundMs, state: true }, { ...alive, pause: 'leaves' }));
    const passes = results.filter((result) => result === proves('move.left, move.right, a, b, pause'));
    expect(results.filter((result) => result.startsWith('fail'))).toEqual([]);
    /* Rounds of 5 s end during half of the waits too: one in twenty of those needs another run. */
    expect(passes.length).toBeGreaterThanOrEqual(28);
  });

  /* It takes long to find the button, and the round ends meanwhile. */
  const slowHands = [
    { ...brief, roundMs: 4_000, findMs: 1_500 },
    { ...brief, findMs: 3_000 },
    { ...brief, roundMs: 8_000, findMs: 4_000 },
  ];

  it('never passes a dead control there, whatever the game does by itself', async () => {
    const passes: string[] = [];
    for (let seed = 1; seed <= 60; seed += 1)
      for (const shift of [0, 1])
        for (const game of [brief, { ...brief, burst: 250 }, { ...brief, state: true }, ...slowHands]) {
          const result = await padVerdict(seed, { ...game, shift }, { ...alive, b: 'nothing' });
          if (result.startsWith('pass')) passes.push(`seed ${seed}, shift ${shift}: ${result}`);
        }
    expect(passes).toEqual([]);
  }, 30_000);
});

describe('a machine that is busy as a round ends (#5418)', () => {
  inVirtualClock();
  const dead: Pad = { ...alive, a: 'nothing', b: 'nothing' };
  /* The slow look comes in each round in turn: it does harm only in the last one before the check has its answer. */
  const each = async (game: Game) => {
    const results: string[] = [];
    for (let seed = 1; seed <= 3; seed += 1)
      for (let slowEnd = 0; slowEnd < 20; slowEnd += 1)
        results.push(await padVerdict(seed, { ...game, slowEnd, burst: 0, restartMs: 3_000 }, dead));
    return results;
  };

  it.each([8_000, 12_000])('blames no game for a control without an answer in rounds of %s ms', async (roundMs) => {
    const results = await each({ ...brief, roundMs });
    expect(results.filter((result) => !/^inconclusive.*rounds are too short to tell/u.test(result))).toEqual([]);
  });

  it('still fails dead controls where rounds are long', async () => {
    const results = await each({ ...brief, roundMs: 25_000 });
    expect(results.filter((result) => !result.startsWith('fail'))).toEqual([]);
  });
});

describe('a control that is declared to do nothing at a moment', () => {
  inVirtualClock();
  const door: Pad = { ...alive, b: 'after', opens: 'answers' };
  const shut = (then?: string) => ({ b: { when: 'the door is shut', ...(then ? { then } : {}) } });

  it('passes once it is proven at another moment', async () => {
    for (let seed = 1; seed <= 5; seed += 1)
      expect(await padVerdict(seed, lives, door, shut('host:opens'))).toBe(
        `${proves('move.left, move.right, a, opens')}; "b" does nothing when the door is shut, and works after host:opens`,
      );
  });

  it('passes like that in rounds of 5 s too, and never passes one that is dead there', async () => {
    const game = { ...brief, state: true };
    for (let seed = 1; seed <= 5; seed += 1) {
      expect(await padVerdict(seed, game, door, shut('host:opens'), 2)).toMatch(/^pass.*works after host:opens$/u);
      expect(await padVerdict(seed, game, { ...door, b: 'nothing' }, shut('host:opens'), 2)).toMatch(
        /^(?:fail|inconclusive: no result for "b")/u,
      );
    }
  });

  it('fails where the way to the other moment needs a control that is not there', async () => {
    expect(await padVerdict(1, lives, door, shut('host:use'))).toBe(
      'fail: "b" does nothing when the door is shut, and host:use cannot be gone here: nothing presses "use"',
    );
  });

  it('proves an action where each set has it: on a controller, each may have another place', async () => {
    const two: Pad = { ...alive, 'use (west)': 'answers', 'use (south)': 'after', opens: 'answers' };
    const sets = { 'use (west)': { sets: ['gameplay'] }, 'use (south)': { sets: ['boat'] } };
    const aboard = { use: { when: 'on land, for the oar', then: 'host:opens' } };
    expect(await padVerdict(1, lives, two, aboard, 2, sets)).toMatch(
      /^pass.*"use \(south\)" does nothing when .*, and works after host:opens$/u,
    );
    expect(await padVerdict(1, lives, { ...two, 'use (west)': 'nothing' }, aboard, 2, sets)).not.toMatch(/^pass/u);
    expect(await padVerdict(1, lives, { ...two, 'use (south)': 'nothing' }, aboard, 2, sets)).toMatch(/^fail/u);
  });

  it('only names a control whose moment this way of playing cannot get to', async () => {
    const extra = { opens: { untried: 'dragged from a button' } };
    expect(await padVerdict(1, lives, door, shut('host:opens'), 1, extra)).toBe(
      `${proves('move.left, move.right, a')}; not tried: b (host:opens cannot be gone here); not tried: opens (dragged from a button)`,
    );
  });

  it('fails without another moment, and where it does nothing there either', async () => {
    expect(await padVerdict(1, lives, door, shut())).toBe(
      'fail: "b" does nothing when the door is shut, but no other moment proves it: say in "then" how to get to one',
    );
    expect(await padVerdict(2, lives, { ...door, b: 'nothing' }, shut('host:opens'))).toBe(
      'fail: "b" does nothing when the door is shut, and nothing after host:opens either',
    );
  });

  /* The app draws a stick whole: a game of falling pieces has nothing for up, and cannot leave it out. */
  it('takes a way of a stick without one', async () => {
    const result = await padVerdict(1, lives, { ...alive, 'move.up': 'nothing' }, { 'move.up': { when: 'ever' } });
    expect(result).toBe(`${proves('move.left, move.right, a, b')}; "move.up" does nothing when ever`);
  });
});
