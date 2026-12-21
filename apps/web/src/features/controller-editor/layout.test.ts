import { describe, expect, it } from 'vitest';

import { centreOf, controlAt, controlElements, moveBy, placeIn } from './layout';

/* A host overlay control as the host draws it, at a fixed client box. */
function control(attrs: Record<string, string>, box: { left: number; top: number; size: number }) {
  const element = document.createElement('div');
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  element.getBoundingClientRect = () =>
    ({
      left: box.left,
      top: box.top,
      width: box.size,
      height: box.size,
      right: box.left + box.size,
      bottom: box.top + box.size,
    }) as DOMRect;
  return element;
}

describe('controller stage layout', () => {
  it('finds the host’s sticks, D-pad and buttons by the ids the inspector uses', () => {
    const layer = document.createElement('div');
    layer.append(
      control({ 'data-stick': 'move' }, { left: 0, top: 0, size: 100 }),
      control({ 'data-action': 'block' }, { left: 0, top: 0, size: 10 }),
    );
    expect([...controlElements(layer).keys()]).toEqual(['stick:move', 'button:block']);
  });

  it('selects the control drawn on top where two overlap, and nothing off every control', () => {
    const layer = document.createElement('div');
    layer.append(
      control({ 'data-stick': 'aim' }, { left: 0, top: 0, size: 100 }),
      control({ 'data-action': 'block' }, { left: 40, top: 40, size: 20 }),
    );
    const controls = controlElements(layer);
    expect(controlAt(controls, 50, 50)).toBe('button:block');
    expect(controlAt(controls, 10, 10)).toBe('stick:aim');
    expect(controlAt(controls, 300, 300)).toBeUndefined();
  });

  it('places by centre fractions, so a place holds on any phone of that shape and never leaves the screen', () => {
    const layer = control({}, { left: 100, top: 0, size: 400 });
    expect(centreOf(layer, control({}, { left: 180, top: 280, size: 40 }))).toEqual({ x: 0.25, y: 0.75 });
    expect(moveBy({ x: 0.25, y: 0.75 }, 40, 400, layer.getBoundingClientRect())).toEqual({ x: 0.35, y: 1 });
  });

  it('places a control in one orientation and leaves the other orientation’s places alone', () => {
    const portrait = placeIn(undefined, 'portrait', 'stick:move', { x: 0.2, y: 0.8 });
    const both = placeIn(portrait, 'landscape', 'stick:move', { x: 0.1, y: 0.7, size: 1.2 });
    expect(both).toEqual({
      version: 1,
      portrait: { 'stick:move': { x: 0.2, y: 0.8 } },
      landscape: { 'stick:move': { x: 0.1, y: 0.7, size: 1.2 } },
    });
  });
});
