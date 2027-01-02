import { expect, it } from 'vitest';

import { expectsHostStick } from '../src/qa-play-check.js';

it('expects a host stick only when the set for a sideways screen has it too', () => {
  const sideways = (low: { layout: string; stick?: string }) =>
    expectsHostStick({
      inputs: {
        actions: { move: 'stick' },
        controls: { gameplay: { layout: 'stick', stick: 'move', landscape: 'low' }, low },
      },
    });
  expect(sideways({ layout: 'dpad', stick: 'move' })).toBe(true);
  expect(sideways({ layout: 'tap' })).toBe(false);
});
