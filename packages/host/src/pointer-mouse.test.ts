import { expect, it } from 'vitest';

import type { ActionFrame } from '@ogm/contracts/input';

import { TouchOverlay } from './overlay.js';

it('preserves stationary secondary mouse edges during a primary drag', () => {
  const layer = document.createElement('div');
  document.body.append(layer);
  const frames: ActionFrame[] = [];
  const overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: (frame) => frames.push(frame),
    touch: 'tap',
    coarsePointer: () => false,
    pointerRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    inputs: {
      actions: { cursor: 'stick', click: 'button', context: 'button', grab: 'button', zoom: 'axis' },
      controls: {
        gameplay: {
          layout: 'tap',
          kind: 'pointer',
          pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'grab', zoom: 'zoom' },
          buttons: [],
        },
      },
    },
  });
  try {
    const surface = layer.querySelector<HTMLElement>('[aria-label="Game pointer"]')!;
    const pointer = (type: string, buttons: number, clientX: number) =>
      surface.dispatchEvent(
        new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', button: 0, buttons, clientX, clientY: 10 }),
      );
    const mouse = (type: string, buttons: number) =>
      surface.dispatchEvent(new MouseEvent(type, { button: 2, buttons, bubbles: true }));

    pointer('pointerdown', 1, 10);
    pointer('pointermove', 1, 20);
    mouse('mousedown', 3);
    mouse('mouseup', 1);
    pointer('pointerup', 0, 20);

    expect(frames.map(({ actions }) => [actions.click, actions.context, actions.grab])).toEqual([
      [true, false, false],
      [true, false, true],
      [true, true, true],
      [true, false, true],
      [false, false, false],
    ]);
  } finally {
    overlay.dispose();
    layer.remove();
  }
});
