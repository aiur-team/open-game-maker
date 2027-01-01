import { expect, it } from 'vitest';

import { sharedControlSpots } from '../src/control-places.js';

const at = (action: string, left: number, top: number, size = 60) => ({
  action,
  rect: { left, top, width: size, height: size },
});

it('names two actions that two sets draw in one spot, and nothing for the same action or a clear spot', () => {
  expect(
    sharedControlSpots({
      gameplay: [at('rotate', 300, 700), at('drop', 380, 700)],
      menu: [at('confirm', 310, 710), at('back', 380, 600), at('drop', 380, 700)],
    }),
  ).toEqual(['rotate in gameplay and confirm in menu share a spot (69%)']);
});

it('ignores a touching corner and a button that is not drawn', () => {
  expect(
    sharedControlSpots({
      gameplay: [at('rotate', 300, 700)],
      menu: [at('confirm', 350, 750), { action: 'back', rect: { left: 300, top: 700, width: 0, height: 0 } }],
    }),
  ).toEqual([]);
});
