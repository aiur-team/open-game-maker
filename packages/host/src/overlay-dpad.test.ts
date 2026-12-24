// @vitest-environment jsdom
import type { ActionFrame } from '@ogm/contracts/input';
import { afterEach, expect, it } from 'vitest';

import { TouchOverlay } from './overlay.js';
import { DPAD_SIZE, dpadDirection } from './overlay-dpad.js';

const at = (degrees: number, held?: number, radius = 50) =>
  dpadDirection(Math.cos((degrees * Math.PI) / 180) * radius, Math.sin((degrees * Math.PI) / 180) * radius, held);

it('gives each straight direction 50 degrees and each diagonal 40, with no gap', () => {
  const count = Array<number>(8).fill(0);
  for (let tenth = 0; tenth < 3600; tenth++) count[at(tenth / 10 + 0.05)!]! += 1;
  expect(count).toEqual([500, 400, 500, 400, 500, 400, 500, 400]);
});

it('answers at any distance from the centre: no dead zone on a first touch', () => {
  for (const radius of [0.5, 3, 50, 400]) expect(at(90, undefined, radius)).toBe(2);
  expect(dpadDirection(0, 0)).toBeUndefined();
});

it('keeps the held direction on the centre and 5 degrees past each border, so it never flickers', () => {
  expect(dpadDirection(0, 0, 4)).toBe(4);
  expect(at(180, 0, 3)).toBe(0);
  /* Right ends at 25 degrees. */
  expect([at(29, 0), at(31, 0)]).toEqual([0, 1]);
  expect([at(21, 1), at(19, 1)]).toEqual([1, 0]);
  /* The same across the turn from 360 to 0. */
  expect([at(331, 0), at(329, 0)]).toEqual([0, 7]);
  let held = at(25);
  const start = held;
  for (let step = 0; step < 50; step++) held = at(25 + (step % 2 ? 4 : -4), held);
  expect(held).toBe(start);
});

let overlay: TouchOverlay | undefined;
afterEach(() => {
  overlay?.dispose();
  document.body.replaceChildren();
});

function mount() {
  const layer = document.createElement('div');
  document.body.append(layer);
  const frames: ActionFrame[] = [];
  overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: (frame) => frames.push(frame),
    touch: 'stick',
    coarsePointer: () => true,
    inputs: {
      actions: { move: 'stick', jump: 'button' },
      controls: {
        gameplay: {
          layout: 'dpad',
          stick: 'move',
          buttonLayout: 'diamond',
          buttons: [{ action: 'jump', icon: 'jump', label: 'Jump', behavior: 'hold' }],
        },
      },
    },
  });
  const pad = layer.querySelector<HTMLElement>('[data-dpad]')!;
  pad.getBoundingClientRect = () => new DOMRect(0, 0, DPAD_SIZE, DPAD_SIZE);
  const send = (type: string, x: number, y: number, pointerId = 1) =>
    pad.dispatchEvent(
      new PointerEvent(type, { pointerId, clientX: DPAD_SIZE / 2 + x, clientY: DPAD_SIZE / 2 + y, bubbles: true }),
    );
  const lit = () => [...pad.querySelectorAll<HTMLElement>('[data-pressed]')].map((arm) => arm.dataset.direction);
  return { layer, frames, pad, send, lit, move: () => frames.at(-1)?.actions.move };
}

it('steers by sliding, lights both arms on a diagonal, and lets go only when the finger lifts', () => {
  const { send, lit, move } = mount();
  send('pointerdown', 0, -50);
  expect([move(), lit()]).toEqual([{ x: 0, y: -1 }, ['up']]);
  send('pointermove', 40, -40);
  expect(move()).toEqual({ x: Math.SQRT1_2, y: -Math.SQRT1_2 });
  expect(lit()).toEqual(['up', 'right']);
  /* Far off the drawn pad it still holds. */
  send('pointermove', 300, 0);
  expect(move()).toEqual({ x: 1, y: 0 });
  /* A second finger on the pad changes nothing. */
  send('pointerdown', -50, 0, 2);
  send('pointerup', -50, 0, 2);
  expect([move(), lit()]).toEqual([{ x: 1, y: 0 }, ['right']]);
  send('pointerup', 300, 0);
  expect([move(), lit()]).toEqual([{ x: 0, y: 0 }, []]);
});

it('holds a direction and a button together', () => {
  const { layer, frames, send } = mount();
  send('pointerdown', -50, 0);
  const jump = layer.querySelector<HTMLElement>('[data-action="jump"]')!;
  jump.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, bubbles: true }));
  expect(frames.at(-1)!.actions).toEqual({ move: { x: -1, y: 0 }, jump: true });
  send('pointermove', 0, 50);
  expect(frames.at(-1)!.actions).toEqual({ move: { x: 0, y: 1 }, jump: true });
});

it('lets go when the controls hide, and needs a fresh touch after', () => {
  const { frames, send, lit, move } = mount();
  send('pointerdown', 50, 0);
  overlay!.setEnabled(false);
  expect([move(), lit()]).toEqual([{ x: 0, y: 0 }, []]);
  overlay!.setEnabled(true);
  const seen = frames.length;
  send('pointermove', 0, 50);
  expect(frames).toHaveLength(seen);
});

it('stays put: no floating zone, level with the diamond, and centred on a first touch at the exact middle', () => {
  const { layer, pad, send, move } = mount();
  expect(layer.querySelector('[data-ogm-stick-zone]')).toBeNull();
  /* The diamond's centre is 106px up. */
  expect(parseFloat(pad.style.bottom) + DPAD_SIZE / 2).toBe(106);
  const before = pad.getAttribute('style');
  send('pointerdown', 0, 0);
  expect(move()).toEqual({ x: 0, y: -1 });
  expect(pad.getAttribute('style')).toBe(before);
});
