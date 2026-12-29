import { describe, expect, it } from 'vitest';

import { answered, keyboardInputs, reachVerdict, touchInputs, type ReachRun } from '../src/qa/reach.js';

/** Twenty still cells at brightness 100, with the first `count` of them at `value`. */
const grid = (count = 0, value = 100) => Array.from({ length: 20 }, (_, cell) => (cell < count ? value : 100));
const still = [grid(), grid()];

describe('an answer to an input', () => {
  it('needs eight cells to change by more than noise', () => {
    expect(answered(still, [grid(8, 140), grid(8, 140)])).toBe(true);
    expect(answered(still, [grid(7, 140), grid(7, 140)])).toBe(false);
    expect(answered(still, [grid(20, 105), grid(20, 105)])).toBe(false);
  });

  it('has to stay: a flash the screen makes by itself is gone again in a later frame', () => {
    expect(answered(still, [grid(20, 200), grid(20, 200), grid()])).toBe(false);
    expect(answered(still, [grid(20, 200), grid(20, 150), grid(20, 130)])).toBe(true);
  });

  it('allows a cell that moves by itself half its swing more', () => {
    const pulse = [grid(20, 80), grid(20, 160)];
    expect(answered(pulse, [grid(20, 200)])).toBe(false);
    expect(answered(pulse, [grid(20, 210)])).toBe(true);
  });

  it('never counts a cell that the app covered in one of the pictures', () => {
    const covered = (count: number) => grid(count, 140).map((value, cell) => (cell === 0 ? Number.NaN : value));
    expect(answered(still, [covered(8), grid(8, 140)])).toBe(false);
    expect(answered(still, [covered(9), covered(9)])).toBe(true);
  });

  it('refuses to judge without pictures', () => {
    expect(() => answered([], still)).toThrow('needs pictures');
    expect(() => answered(still, [])).toThrow('needs pictures');
  });
});

describe('the inputs of one way of playing', () => {
  it('takes the first key of each action: Confirm, directions, the rest, then Back', () => {
    const inputs = keyboardInputs({
      Escape: 'back',
      KeyJ: 'attack',
      ArrowLeft: 'move.left',
      KeyA: 'move.left',
      Enter: 'confirm',
      Space: 'confirm',
    });
    expect(inputs.map((input) => input.name)).toEqual([
      'confirm (Enter)',
      'move.left (ArrowLeft)',
      'attack (KeyJ)',
      'back (Escape)',
    ]);
    expect(inputs[0]!.move).toEqual({ kind: 'key', key: 'Enter' });
  });

  it('takes every control of every set once, and then taps', () => {
    const inputs = touchInputs([
      { stick: 'move', buttons: [{ action: 'back' }, { action: 'confirm' }] },
      {
        stick: 'move',
        secondStick: 'aim',
        secondStickMode: 'floating',
        secondStickTap: 'attack',
        buttons: [{ action: 'block' }, { action: 'confirm' }],
      },
    ]);
    expect(inputs.filter(({ move }) => move.kind !== 'tap').map(({ name }) => name)).toEqual([
      'confirm',
      ...['down', 'up', 'right', 'left'].map((direction) => `move.${direction}`),
      ...['down', 'up', 'right', 'left'].map((direction) => `aim.${direction}`),
      'attack',
      'block',
      'back',
    ]);
    expect(inputs.at(-1)!.move.kind).toBe('tap');
  });

  it('taps rows less than a button apart on a tall phone, the middle first', () => {
    const rows = touchInputs([]).map(({ move }) => (move.kind === 'tap' ? move.y : Number.NaN));
    expect(Math.abs(rows[0]! - 0.5)).toBeLessThan(0.05);
    const sorted = [0, ...rows.sort((a, b) => a - b), 1];
    expect(Math.max(...sorted.slice(1).map((y, index) => (y - sorted[index]!) * 844))).toBeLessThan(56);
  });

  it('has no tap on a second stick that is fixed, because the app fires none from it', () => {
    const inputs = touchInputs([{ secondStick: 'aim', secondStickMode: 'fixed', secondStickTap: 'attack' }]);
    expect(inputs.map((input) => input.name)).not.toContain('attack');
  });
});

describe('the verdict of all ways', () => {
  const run = (verdict: ReachRun['verdict']) => ({ verdict }) as ReachRun;

  it('fails on one dead screen, passes only when every way passed, and otherwise says nothing', () => {
    expect(reachVerdict([run('inconclusive'), run('fail')])).toBe('fail');
    expect(reachVerdict([run('pass'), run('pass')])).toBe('pass');
    expect(reachVerdict([run('pass'), run('inconclusive')])).toBe('inconclusive');
    expect(reachVerdict([])).toBe('inconclusive');
  });
});
