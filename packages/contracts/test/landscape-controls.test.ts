import { expect, it } from 'vitest';

import {
  askedControls,
  controlSetSchema,
  controlsFor,
  hostControlSetSchema,
  unknownControlKeys,
} from '../src/input.js';

type Set = { layout: 'tap'; buttons: never[]; landscape?: string };
const set = (more: object = {}): Set => ({ layout: 'tap', buttons: [], ...more });
const upright = set({ landscape: 'low' });
const [low, menu] = [set({ touchEvents: true }), set()];
const controls: Record<string, Set> = { gameplay: upright, low, menu };

it('draws the set that `landscape` names only on a screen wider than tall', () => {
  expect(controlsFor(controls, false)).toBe(controls);
  const sideways = controlsFor(controls, true);
  expect(Object.keys(sideways)).toEqual(['gameplay', 'low', 'menu']);
  expect(sideways.gameplay).toBe(low);
  expect(sideways.menu).toBe(menu);
  /* A name the game does not declare leaves its own set. */
  expect(controlsFor({ gameplay: upright }, true).gameplay).toBe(upright);
});

it('leaves a set that only stands in for another out of those a game asks for', () => {
  expect(askedControls(controls)).toEqual({ gameplay: upright, menu });
  expect(askedControls(controls, true)).toEqual({ gameplay: low, menu });
});

it('is a name in the strict schema and in the host’s', () => {
  for (const schema of [controlSetSchema, hostControlSetSchema]) {
    expect(schema.parse(upright)).toEqual(upright);
    expect(schema.safeParse(set({ landscape: low })).success).toBe(false);
  }
  expect(unknownControlKeys({ gameplay: upright })).toEqual([]);
});
