import type { ActionValue } from '@ogm/contracts/input';
import { expect, it } from 'vitest';

import { wholeFramePresses } from './whole-frame.js';

function engine() {
  const presses = wholeFramePresses();
  /** One drawn frame that runs a step for each value, and what the engine finds held when it then looks. */
  return (...steps: (ActionValue | undefined)[]) => {
    let last: ActionValue | undefined;
    presses.drawFrame(0, () => {
      for (const [tick, go] of steps.entries())
        last = presses.mapFrame({ playerIndex: 0, tick, source: 'gamepad', actions: go === undefined ? {} : { go } })
          .actions.go;
    });
    return last;
  };
}

it('shows an engine that looks once per drawn frame a press that ended within that frame, for one frame', () => {
  const draw = engine();
  expect(draw(false, true, false)).toBe(true);
  expect(draw(false, false, false)).toBe(false);
  expect(draw({ x: 0, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 0 })).toEqual({ x: -1, y: 0 });
});

it('lets go of a held button in the frame it is released', () => {
  const draw = engine();
  expect(draw(true, true, true)).toBe(true);
  expect(draw(true, false, false)).toBe(false);
});

it('does not bring back a press that was taken away', () => {
  const draw = engine();
  expect(draw(true, undefined, undefined)).toBeUndefined();
  expect(draw(true, false)).toBe(true);
});
