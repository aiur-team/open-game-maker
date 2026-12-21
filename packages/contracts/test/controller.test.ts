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

  it('reads an icon or a blank, a floating area, and the editor design that made the layout', () => {
    const layout = {
      version: 1,
      portrait: {
        'button:block': { x: 0.8, y: 0.8, icon: 'block' },
        'button:jump': { x: 0.6, y: 0.8, icon: 'none' },
        'stick:aim': { x: 0.8, y: 0.6, zone: { x: 0.5, y: 0.4, width: 0.5, height: 0.6 } },
      },
      design: {
        source: 'custom',
        next: 4,
        groups: [],
        controls: [
          { id: 'c1', type: 'button', size: 100, x: 0.8, y: 0.8, action: 'block', icon: 'block' },
          { id: 'c2', type: 'button', size: 90, x: 0.6, y: 0.8 },
          {
            id: 'c3',
            type: 'stick',
            size: 100,
            x: 0.8,
            y: 0.6,
            float: true,
            zone: { x: 0.5, y: 0.4, width: 0.5, height: 0.6 },
          },
        ],
      },
    };
    expect(readControllerLayout(layout)).toEqual(layout);
  });

  it('ignores a design with more sticks or buttons than the host draws, or an unknown icon', () => {
    const stick = { type: 'stick', size: 100, x: 0.5, y: 0.5 };
    const button = { type: 'button', size: 100, x: 0.5, y: 0.5 };
    const design = (controls: object[]) => ({
      version: 1,
      design: { source: 'custom', next: 9, groups: [], controls: controls.map((c, i) => ({ id: `c${i}`, ...c })) },
    });
    expect(readControllerLayout(design([stick, stick, button, button, button, button, button]))).toBeDefined();
    expect(readControllerLayout(design([stick, stick, stick]))).toBeUndefined();
    expect(readControllerLayout(design(Array.from({ length: 6 }, () => button)))).toBeUndefined();
    expect(
      readControllerLayout({ version: 1, portrait: { 'button:a': { x: 0, y: 0, icon: 'unicorn' } } }),
    ).toBeUndefined();
  });
});
