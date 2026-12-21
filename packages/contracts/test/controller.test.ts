import { describe, expect, it } from 'vitest';

import { readControllerLayout } from '../src/controller.js';

/* #3402: a saved layout is read back only when every part is valid; anything else shows the game's own controls. */
describe('controller layout', () => {
  it('reads a layout that places controls named by any action', () => {
    const layout = {
      version: 1,
      set: { layout: 'dpad', stick: 'move', buttons: [] },
      portrait: { 'stick:move': { x: 0, y: 1 }, 'button:fire.primary': { x: 0.5, y: 0.5, size: 2 } },
      landscape: {},
    };
    expect(readControllerLayout(layout)).toEqual(layout);
  });

  it('ignores a newer version, an off-screen place, an out-of-range size, an unknown key or an extra field', () => {
    const place = { x: 0.5, y: 0.5 };
    for (const bad of [
      { version: 2 },
      { version: 1, portrait: { 'stick:move': { x: 1.1, y: 0.5 } } },
      { version: 1, portrait: { 'stick:move': { ...place, size: 3 } } },
      { version: 1, portrait: { 'axis:zoom': place } },
      { version: 1, portrait: { 'button:': place } },
      { version: 1, mirrored: true },
      'layout',
      null,
    ])
      expect(readControllerLayout(bad)).toBeUndefined();
  });
});
