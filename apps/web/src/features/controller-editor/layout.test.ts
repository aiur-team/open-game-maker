import { describe, expect, it } from 'vitest';

import { applyAdjust, controlAt, controlElements, DEFAULT_ADJUST } from './layout';

/* A host overlay control as the host draws it, at a fixed client box. */
function control(attrs: Record<string, string>, box: { left: number; top: number; size: number }) {
  const element = document.createElement('div');
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  element.getBoundingClientRect = () =>
    ({ left: box.left, top: box.top, right: box.left + box.size, bottom: box.top + box.size }) as DOMRect;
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

  it('applies a move and size on top of the host’s place, and clears them on reset', () => {
    const element = document.createElement('div');
    applyAdjust(element, { size: 140, offset: { x: -40.4, y: 12.6 } });
    expect([element.style.scale, element.style.translate]).toEqual(['1.4', '-40px 13px']);
    applyAdjust(element, DEFAULT_ADJUST);
    expect([element.style.scale, element.style.translate]).toEqual(['', '']);
  });
});
