import { describe, expect, it } from 'vitest';

import type { ControlDecl } from '@ogm/contracts';

import { fitCurve, linkedChanges, moveCurve } from '../src/links.js';

const number = (id: string, value: number, below?: string, more: Partial<ControlDecl['widget']> = {}): ControlDecl => ({
  id,
  label: id,
  scope: 'global',
  path: `/globals/${id}`,
  widget: { kind: 'slider', min: 1, max: 5, step: 1, ...more } as ControlDecl['widget'],
  default: value,
  ...(below ? { below: { control: below, by: 1 } } : {}),
});
const nothingSaved = () => undefined;

describe('values that depend on each other', () => {
  const chain = [number('a.a', 1, 'b.b'), number('b.b', 2, 'c.c'), number('c.c', 3)];

  /* One push alone would leave the next pair broken, and the game would refuse the design. */
  it('pushes all along a chain and stops where its end has no room left', () => {
    expect(linkedChanges(chain, nothingSaved, { 'a.a': 5 })).toEqual({ 'a.a': 3, 'b.b': 4, 'c.c': 5 });
    expect(linkedChanges(chain, (id) => ({ 'a.a': 3, 'b.b': 4, 'c.c': 5 })[id], { 'c.c': 1 })).toEqual({
      'a.a': 1,
      'b.b': 2,
      'c.c': 3,
    });
  });

  /* The game refuses a floor above the base. */
  it('takes the lower limit down with the upper one', () => {
    const pair = [
      number('a.floor', 8, 'a.base', { max: 60 } as never),
      number('a.base', 40, undefined, { max: 120 } as never),
    ];
    const touching = pair.map((one) => (one.below ? { ...one, below: { control: 'a.base' } } : one));
    expect(linkedChanges(touching, nothingSaved, { 'a.base': 6 })).toEqual({ 'a.base': 6, 'a.floor': 6 });
  });

  it('leaves a neighbour alone that has room, and lets one come back within a drag', () => {
    expect(linkedChanges(chain, (id) => (id === 'c.c' ? 5 : undefined), { 'b.b': 3 })).toEqual({ 'b.b': 3 });
    expect(linkedChanges(chain, nothingSaved, { 'a.a': 1 })).toEqual({ 'a.a': 1 });
  });

  it('puts a pushed value on its own steps', () => {
    const pair = [number('low.v', 1, 'high.v'), number('high.v', 4, undefined, { min: 0, max: 12, step: 4 } as never)];
    expect(linkedChanges(pair, nothingSaved, { 'low.v': 4 })).toEqual({ 'low.v': 4, 'high.v': 8 });
  });

  it('gives a preset exactly the values it asks for when they agree', () => {
    const wanted = { 'a.a': 3, 'b.b': 4, 'c.c': 5 };
    expect(linkedChanges(chain, nothingSaved, wanted)).toEqual(wanted);
  });

  it('does not hang on a circle that slipped through', () => {
    const circle = [number('a.a', 1, 'b.b'), number('b.b', 2, 'a.a')];
    expect(linkedChanges(circle, nothingSaved, { 'a.a': 3 })).toHaveProperty('b.b');
  });
});

describe('a curve whose length is a setting', () => {
  const curve: ControlDecl = {
    ...number('rules.fall', 0),
    widget: { kind: 'curve', min: 2, max: 60, step: 1, shape: 'falling', length: { control: 'rules.levels' } },
    default: [48, 38, 28, 20, 14],
  };
  const controls = [number('rules.levels', 5, undefined, { max: 20 } as never), curve];

  it('repeats its last value or is cut in the same step as the length', () => {
    const longer = linkedChanges(controls, nothingSaved, { 'rules.levels': 7 });
    expect(longer).toEqual({ 'rules.levels': 7, 'rules.fall': [48, 38, 28, 20, 14, 14, 14] });
    expect(linkedChanges(controls, (id) => longer[id], { 'rules.levels': 5 })['rules.fall']).toEqual(curve.default);
  });

  it('fits the curve of a preset to the length there is', () => {
    expect(linkedChanges(controls, nothingSaved, { 'rules.fall': [60, 50] })).toEqual({
      'rules.fall': [60, 50, 50, 50, 50],
    });
    expect(fitCurve([3, 2, 1], 2)).toEqual([3, 2]);
  });
});

describe('one value of a curve', () => {
  const falling = [48, 38, 28, 20, 14];
  it('takes the others along only as far as its shape needs', () => {
    expect(moveCurve(falling, 2, 40, 'falling')).toEqual([48, 40, 40, 20, 14]);
    expect(moveCurve(falling, 2, 12, 'falling')).toEqual([48, 38, 12, 12, 12]);
    expect(moveCurve([2, 4, 5, 6, 7], 1, 6, 'rising')).toEqual([2, 6, 6, 6, 7]);
    expect(moveCurve([2, 4, 5, 6, 7], 3, 3, 'rising')).toEqual([2, 3, 3, 3, 7]);
  });
  it('moves alone in a curve without a shape', () => {
    expect(moveCurve([3, 9, 1], 1, 2)).toEqual([3, 2, 1]);
  });
});
