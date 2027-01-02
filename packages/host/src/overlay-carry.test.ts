// @vitest-environment jsdom
import type { GameManifest } from '@ogm/contracts/game';
import type { ActionFrame } from '@ogm/contracts/input';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { TouchOverlay } from './overlay.js';

type Controls = NonNullable<GameManifest['inputs']['controls']>;
type Button = Controls[string]['buttons'][number];
const button = (action: string, more: Partial<Button> = {}): Button =>
  ({ action, icon: 'jump', label: action, behavior: 'hold', ...more }) as Button;
const dpad = (buttons: Button[]) => ({ layout: 'dpad', stick: 'move', buttons }) as Controls[string];
const stick = (buttons: Button[], more = {}) =>
  ({ layout: 'stick', stick: 'move', buttons, ...more }) as Controls[string];

/* jsdom lays nothing out, so sticks stand at the left and buttons where their own styles put them. */
const PAD = { x: 24, y: 400, size: 144 };
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.ogmStickZone) return new DOMRect(this.style.left === 'auto' ? 400 : 0, 300, 400, 300);
    if (this.dataset.dpad !== undefined) return new DOMRect(PAD.x, PAD.y, PAD.size, PAD.size);
    if (this.dataset.stick) return new DOMRect(this.style.left === 'auto' ? 600 : 24, 444, 100, 100);
    if (this.dataset.action) {
      const size = parseFloat(this.style.width);
      return new DOMRect(
        800 - parseFloat(this.style.right) - size,
        600 - parseFloat(this.style.bottom) - size,
        size,
        size,
      );
    }
    return new DOMRect(0, 0, 0, 0);
  });
});

let overlay: TouchOverlay | undefined;
afterEach(() => {
  overlay?.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(controls: Controls) {
  const layer = document.createElement('div');
  document.body.append(layer);
  const frames: ActionFrame[] = [];
  const game = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: (frame) => frames.push(frame),
    touch: 'stick',
    coarsePointer: () => true,
    inputs: { actions: { move: 'stick', aim: 'stick', jump: 'button', use: 'button' }, controls },
  });
  overlay = game;
  const on = (selector: string) => layer.querySelector<HTMLElement>(selector)!;
  /* Every later event goes to what the finger came down on: the hardest case, a browser without pointer capture. */
  const finger = (target: HTMLElement, pointerId: number, x: number, y: number) => {
    const send = (type: string, x: number, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId, clientX: x, clientY: y }),
      );
    send('pointerdown', x, y);
    return { move: (x: number, y: number) => send('pointermove', x, y), lift: () => send('pointerup', x, y) };
  };
  /* The frames that one change of the set sends. */
  const change = (layout: string) => {
    const before = frames.length;
    game.setLayout(layout);
    return frames.slice(before);
  };
  return { layer, frames, on, finger, change, actions: () => frames.at(-1)!.actions };
}

const centre = { x: PAD.x + PAD.size / 2, y: PAD.y + PAD.size / 2 };

it('keeps a direction from the pad to a stick and back, without a gap, until the finger lifts', () => {
  const { layer, on, finger, change, actions } = mount({
    menu: dpad([button('use')]),
    gameplay: stick([button('jump')]),
  });
  change('menu');
  const thumb = finger(on('[data-dpad]'), 1, centre.x + 55, centre.y);
  expect(actions()).toMatchObject({ move: { x: 1, y: 0 } });
  const [frame, ...more] = change('gameplay');
  expect(more).toEqual([]);
  expect(frame).toMatchObject({ actions: { move: { x: 1, y: 0 } } });
  expect(frame!.cancelPending).toBeUndefined();
  /* Half way back to where the stick's centre now is. */
  thumb.move(centre.x + 30, centre.y);
  expect(actions()).toMatchObject({ move: { x: 0.5, y: 0 } });
  expect(change('menu').map(({ actions }) => actions.move)).toEqual([{ x: 1, y: 0 }]);
  thumb.move(centre.x, centre.y - 50);
  expect(actions()).toMatchObject({ move: { x: 0, y: -1 } });
  thumb.lift();
  expect(actions()).toMatchObject({ move: { x: 0, y: 0 } });
  return vi.waitFor(() => expect(layer.querySelector('[data-ogm-touched]')).toBeNull());
});

it('leaves a thumb at rest on a stick at rest on the pad', () => {
  const { on, finger, change, actions } = mount({ menu: dpad([]), gameplay: stick([]) });
  const thumb = finger(on('[data-ogm-stick-zone]'), 1, 60, 420);
  expect(change('menu').map(({ actions }) => actions.move)).toEqual([{ x: 0, y: 0 }]);
  thumb.move(62, 420);
  expect(actions()).toMatchObject({ move: { x: 0, y: 0 } });
  thumb.move(90, 420);
  expect(actions()).toMatchObject({ move: { x: 1, y: 0 } });
});

it('keeps a button both sets have in one place, and releases the others once', () => {
  const { on, finger, change, actions } = mount({
    menu: stick([button('jump')]),
    gameplay: stick([button('jump'), button('use')]),
  });
  const jump = finger(on('[data-action="jump"]'), 1, 740, 540);
  finger(on('[data-action="use"]'), 2, 660, 540);
  expect(change('menu').map(({ actions }) => actions)).toMatchObject([{ jump: true, use: false }]);
  jump.lift();
  expect(actions()).toMatchObject({ jump: false });
});

it('releases a button that the new set has somewhere else', () => {
  const { on, finger, change } = mount({
    menu: stick([button('use'), button('jump')]),
    gameplay: stick([button('jump'), button('use')]),
  });
  finger(on('[data-action="jump"]'), 1, 740, 540);
  expect(change('menu')).toMatchObject([{ cancelPending: true, actions: { jump: false } }]);
});

it.each(['fixed', 'floating'])('releases a stick that the new set has %s at the other side', (secondStickMode) => {
  const other = { layout: 'two-stick', stick: 'aim', secondStick: 'move', secondStickMode, buttons: [] };
  const { on, finger, change } = mount({ other: other as unknown as Controls[string], gameplay: stick([]) });
  finger(on('[data-ogm-stick-zone]'), 1, 60, 420).move(110, 420);
  expect(change('other')).toMatchObject([{ cancelPending: true, actions: { move: { x: 0, y: 0 } } }]);
});

it('keeps the stick that a held button steers', () => {
  const drag = button('jump', { dragStick: 'aim' });
  const { on, finger, change, actions } = mount({ menu: stick([drag]), gameplay: stick([drag]) });
  const thumb = finger(on('[data-action="jump"]'), 1, 740, 540);
  thumb.move(765, 540);
  expect(change('menu')).toMatchObject([{ actions: { jump: true, aim: { x: 0.5, y: 0 } } }]);
  thumb.move(740, 515);
  expect(actions()).toMatchObject({ jump: true, aim: { x: 0, y: -0.5 } });
  thumb.lift();
  expect(actions()).toMatchObject({ jump: false, aim: { x: 0, y: 0 } });
});

const tapStick = {
  layout: 'two-stick',
  stick: 'aim',
  secondStick: 'move',
  secondStickMode: 'floating',
  secondStickTap: 'use',
  buttons: [],
} as unknown as Controls[string];

it('takes the lift of a kept finger for no tap', () => {
  const { on, finger, change, frames } = mount({ gameplay: tapStick, wide: tapStick });
  finger(on('[data-ogm-stick-zone="move"]'), 1, 60, 420).lift();
  expect(frames.some(({ actions }) => actions.use === true)).toBe(true);
  overlay!.setEnabled(false);
  overlay!.setEnabled(true);
  frames.length = 0;
  const thumb = finger(on('[data-ogm-stick-zone="move"]'), 2, 60, 420);
  change('wide');
  thumb.lift();
  expect(frames.some(({ actions }) => actions.use === true)).toBe(false);
});

it('keeps the press of a thumb that rested on a stick and then aimed', () => {
  vi.useFakeTimers();
  try {
    const { on, finger, change, actions } = mount({ gameplay: tapStick, wide: tapStick });
    const thumb = finger(on('[data-ogm-stick-zone="move"]'), 1, 60, 420);
    vi.advanceTimersByTime(300);
    thumb.move(85, 420);
    expect(actions()).toMatchObject({ use: true, move: { x: 0.5, y: 0 } });
    expect(change('wide')).toMatchObject([{ actions: { use: true, move: { x: 0.5, y: 0 } } }]);
    thumb.lift();
    expect(actions()).toMatchObject({ use: false, move: { x: 0, y: 0 } });
  } finally {
    vi.useRealTimers();
  }
});

it('leaves no part of the old pad under another finger', () => {
  const { layer, on, finger, change } = mount({ menu: dpad([]), gameplay: stick([]) });
  change('menu');
  finger(on('[data-dpad]'), 1, centre.x + 55, centre.y);
  change('gameplay');
  const old = layer.querySelector<HTMLElement>('[data-ogm-touched]')!;
  const parts = [old, ...old.querySelectorAll<HTMLElement>('*')].filter(({ style }) => style.pointerEvents === 'auto');
  expect(parts).toEqual([]);
});
