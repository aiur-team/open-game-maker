import { afterEach, expect, it, vi } from 'vitest';

import { ControlAreas } from './control-areas.js';

/* A phone held sideways with a diamond of 60px buttons at the right; jsdom lays nothing out, so each box is given. */
const SCREEN = { width: 844, height: 390 };
const DIAMOND = { top: [700, 180], left: [640, 240], right: [760, 240], bottom: [700, 300] } as const;
const SIZE = 60;

const boxes = new WeakMap<Element, DOMRect>();
afterEach(() => document.body.replaceChildren());

function controls(hostTouches: boolean) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.ogmControlArea === undefined) return boxes.get(this) ?? new DOMRect();
    const px = (value: string) => Number.parseFloat(value);
    return new DOMRect(px(this.style.left), px(this.style.top), px(this.style.width), px(this.style.height));
  });
  const layer = document.createElement('div');
  boxes.set(layer, new DOMRect(0, 0, SCREEN.width, SCREEN.height));
  document.body.append(layer);
  const pressed: string[] = [];
  const buttons = Object.entries(DIAMOND).map(([action, [x, y]]) => {
    const button = document.createElement('button');
    button.dataset.action = action;
    boxes.set(button, new DOMRect(x, y, SIZE, SIZE));
    for (const type of ['pointerdown', 'pointerup'])
      button.addEventListener(type, () => pressed.push(`${type === 'pointerdown' ? 'down' : 'up'} ${action}`));
    layer.append(button);
    return button;
  });
  const areas = new ControlAreas(
    layer,
    () => true,
    () => hostTouches,
  );
  areas.update();
  /* What a finger lands on: a button, else the topmost area there, else the game. */
  const at = (x: number, y: number) => {
    const inside = (element: Element) => {
      const box = element.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    };
    return (
      buttons.find(inside) ?? [...layer.querySelectorAll('[data-ogm-control-area]')].reverse().find(inside) ?? null
    );
  };
  const event = (type: string, x: number, y: number, pointerId = 1) =>
    new PointerEvent(type, { pointerId, pointerType: 'touch', clientX: x, clientY: y, bubbles: true });
  /** Touch down at a point; `game` when no control or area is there. */
  const tap = (x: number, y: number, pointerId = 1) => {
    const target = at(x, y);
    if (!target) return 'game';
    target.dispatchEvent(event('pointerdown', x, y, pointerId));
    return pressed.at(-1) ?? 'nothing';
  };
  /* A held button captures its finger, so the moves of that finger arrive there wherever it is. */
  const move = (from: HTMLElement, x: number, y: number, pointerId = 1) =>
    from.dispatchEvent(event('pointermove', x, y, pointerId));
  return {
    areas,
    pressed,
    tap,
    move,
    button: (action: keyof typeof DIAMOND) => buttons.find((b) => b.dataset.action === action)!,
  };
}

it('in a game that takes its own touches, a tap 8px beside a button presses it', () => {
  const { tap } = controls(true);
  expect(tap(DIAMOND.bottom[0] + 30, DIAMOND.bottom[1] + SIZE + 8)).toBe('down bottom');
  expect(tap(DIAMOND.left[0] - 8, DIAMOND.left[1] + 30)).toBe('down left');
});

it('in a game that takes its own touches, a tap 30px from every button reaches the game', () => {
  const { tap, pressed } = controls(true);
  expect(tap(DIAMOND.left[0] - 30, DIAMOND.left[1] + 30)).toBe('game');
  expect(tap(DIAMOND.top[0] + 30, DIAMOND.top[1] - 30)).toBe('game');
  /* Out towards the screen's edge too: the game's picture may reach it. */
  expect(tap(DIAMOND.right[0] + SIZE + 20, DIAMOND.right[1] + 30)).toBe('game');
  expect(pressed).toEqual([]);
});

it('in a game played with our controls alone, a near miss still presses the nearest button', () => {
  const { tap } = controls(false);
  /* Below the diamond, out to the screen's bottom edge. */
  expect(tap(DIAMOND.bottom[0] + 30, SCREEN.height - 2)).toBe('down bottom');
  /* Out to the right edge. */
  expect(tap(SCREEN.width - 2, DIAMOND.right[1] + 30)).toBe('down right');
  /* In the gap between two buttons, nearer the top one. */
  expect(tap(DIAMOND.top[0] + SIZE + 5, DIAMOND.top[1] + 20)).toBe('down top');
});

for (const hostTouches of [true, false]) {
  it(`a finger that came down on a button keeps it while it slides off (${hostTouches ? 'own touches' : 'our controls alone'})`, () => {
    const { tap, move, pressed, button } = controls(hostTouches);
    expect(tap(DIAMOND.top[0] + 30, DIAMOND.top[1] + 30, 7)).toBe('down top');
    move(button('top'), DIAMOND.top[0] - 40, DIAMOND.top[1] - 40, 7);
    move(button('top'), 100, 100, 7);
    expect(pressed).toEqual(['down top']);
  });
}
