import { expect, it } from 'vitest';

import { expectsHostStick } from '../src/qa-play-check.js';

it('expects the host stick of the set that this shape of screen shows', () => {
  const stick = { layout: 'stick', stick: 'move' };
  const expected = (upright: object, low: object) => {
    const controls = { gameplay: { ...upright, landscape: 'low' }, low };
    const manifest = { inputs: { actions: { move: 'stick' }, controls } };
    return [expectsHostStick(manifest), expectsHostStick(manifest, true)];
  };
  expect(expected(stick, { layout: 'dpad', stick: 'move' })).toEqual([true, true]);
  expect(expected(stick, { layout: 'tap' })).toEqual([true, false]);
  expect(expected({ layout: 'tap' }, stick)).toEqual([false, true]);
});
