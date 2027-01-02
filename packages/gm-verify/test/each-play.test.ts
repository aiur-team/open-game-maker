import { describe, expect, it } from 'vitest';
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

  it('fails a button that is on the screen and cannot be pressed, and names one of another screen', async () => {
    expect(await padVerdict(1, lives, { ...alive, b: 'covered' })).toMatch(/^fail: "b" cannot be pressed in play/u);
    expect(await padVerdict(1, lives, { ...alive, b: 'absent' })).toBe(
      `${proves('move.left, move.right, a')}; not on the screen in play: b`,
    );
  });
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

  it('never passes a dead control there, whatever the game does by itself', async () => {
    const passes: string[] = [];
    for (let seed = 1; seed <= 60; seed += 1)
      for (const shift of [0, 1])
        for (const game of [brief, { ...brief, burst: 250 }, { ...brief, state: true }]) {
          const result = await padVerdict(seed, { ...game, shift }, { ...alive, b: 'nothing' });
          if (result.startsWith('pass')) passes.push(`seed ${seed}, shift ${shift}: ${result}`);
        }
    expect(passes).toEqual([]);
  }, 30_000);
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

  it('fails without another moment, and where it does nothing there either', async () => {
    expect(await padVerdict(1, lives, door, shut())).toBe(
      'fail: "b" does nothing when the door is shut, but no other moment proves it: say in "then" how to get to one',
    );
    expect(await padVerdict(1, lives, { ...door, b: 'nothing' }, shut('host:opens'))).toBe(
      'fail: "b" does nothing when the door is shut, and nothing after host:opens either',
    );
  });

  /* The app draws a stick whole: a game of falling pieces has nothing for up, and cannot leave it out. */
  it('takes a way of a stick without one', async () => {
    const result = await padVerdict(1, lives, { ...alive, 'move.up': 'nothing' }, { 'move.up': { when: 'ever' } });
    expect(result).toBe(`${proves('move.left, move.right, a, b')}; "move.up" does nothing when ever`);
  });
});
