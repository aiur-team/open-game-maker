import { describe, expect, it } from 'vitest';

import type { ControlDecl } from '@ogm/contracts';

import { dialPosition, dialValues, DIAL_END } from '../src/dial.js';

const slider = (id: string, value: number, min: number, max: number, step?: number) =>
  ({
    ...{ id, label: id, scope: 'global', path: `/globals/${id}`, default: value },
    widget: { kind: 'slider', min, max, step },
  }) as ControlDecl;
/** An adventure that gets kinder. */
const adventure = [slider('hero.hearts', 5, 1, 9, 1), slider('hero.damagetaken', 100, 25, 200, 25)];
const mercy = {
  targets: [
    { control: 'hero.hearts', from: 3, to: 9 },
    { control: 'hero.damagetaken', from: 100, to: 25 },
  ],
};
/** A racing game where one dial makes everything faster. */
const race = [
  slider('car.speed', 1, 0.5, 2, 0.05),
  slider('rival.speed', 1, 0.5, 2),
  slider('belt.speed', 30, 10, 90, 5),
];
const pace = {
  targets: [
    { control: 'car.speed', from: 0.8, to: 1.6 },
    { control: 'rival.speed', from: 0.7, to: 1.7 },
    { control: 'belt.speed', from: 20, to: 80 },
  ],
};
const at = (values: Record<string, number>) => (id: string) => values[id];

describe('one dial for several values', () => {
  it('sets each on a step of its own control', () => {
    expect(dialValues(mercy, adventure, 10)).toEqual({ 'hero.hearts': 6, 'hero.damagetaken': 75 });
    expect(dialValues(pace, race, 5)).toEqual({ 'car.speed': 1, 'rival.speed': 0.95, 'belt.speed': 35 });
  });

  it('has exactly what the game declares at its ends', () => {
    expect(dialValues(mercy, adventure, 0)).toEqual({ 'hero.hearts': 3, 'hero.damagetaken': 100 });
    expect(dialValues(pace, race, DIAL_END)).toEqual({ 'car.speed': 1.6, 'rival.speed': 1.7, 'belt.speed': 80 });
  });

  it('finds its place again from the values alone', () => {
    for (const position of [0, 7, DIAL_END])
      expect(dialPosition(pace, race, at(dialValues(pace, race, position)))).toBe(position);
  });

  /* A hand-made mix must not be moved, nor shown as one of the dial's. */
  it('has no place for values changed by hand', () => {
    expect(dialPosition(mercy, adventure, at({ 'hero.hearts': 6, 'hero.damagetaken': 200 }))).toBeUndefined();
  });

  /* Two positions set the same; the thumb would jump away from the finger. */
  it('stays where the hand left it', () => {
    const same = dialValues(mercy, adventure, 10);
    expect(dialValues(mercy, adventure, 9)).toEqual(same);
    expect(dialPosition(mercy, adventure, at(same), 9)).toBe(9);
    expect(dialPosition(mercy, adventure, at(same), 10)).toBe(10);
    expect(dialPosition(mercy, adventure, at(same), 2)).toBe(10);
  });
});
