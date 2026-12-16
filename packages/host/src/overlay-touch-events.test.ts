import { expect, it, vi } from 'vitest';

import type { ActionFrame } from '@ogm/contracts/input';

import { TouchOverlay } from './overlay.js';
import { PointerTouch } from './pointer-touch.js';

it('forwards two independent touch contacts and cancels them when the overlay stops', () => {
  const layer = document.createElement('div');
  document.body.append(layer);
  const frames: ActionFrame[] = [];
  const overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: (frame) => frames.push(frame),
    touch: 'tap',
    coarsePointer: () => true,
    pointerRect: () => ({ left: 100, top: 50, width: 200, height: 100 }),
    inputs: {
      actions: { cursor: 'stick', click: 'button', context: 'button', grab: 'button', zoom: 'axis' },
      controls: {
        gameplay: {
          layout: 'tap',
          kind: 'pointer',
          touchEvents: true,
          pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'grab', zoom: 'zoom' },
          buttons: [],
        },
      },
    },
  });
  try {
    const surface = layer.querySelector<HTMLElement>('[aria-label="Game pointer"]')!;
    const other = document.createElement('button');
    layer.append(other);
    other.focus();
    const touch = (type: string, pointerId: number, clientX: number, clientY: number) =>
      surface.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, clientX, clientY }));
    touch('pointerdown', 11, 120, 60);
    expect(document.activeElement).toBe(surface);
    touch('pointerdown', 12, 260, 130);
    touch('pointermove', 11, 140, 70);
    overlay.setEnabled(false);
    expect(frames.flatMap((frame) => frame.touches ?? [])).toEqual([
      { kind: 'start', id: 11, position: { x: 0.1, y: 0.1 } },
      { kind: 'start', id: 12, position: { x: 0.8, y: 0.8 } },
      { kind: 'move', id: 11, position: { x: 0.2, y: 0.2 } },
      { kind: 'cancel', id: 11, position: { x: 0.2, y: 0.2 } },
      { kind: 'cancel', id: 12, position: { x: 0.8, y: 0.8 } },
    ]);
  } finally {
    overlay.dispose();
    layer.remove();
  }
});

it('batches ordered high-rate contact samples and keeps the release', () => {
  vi.useFakeTimers();
  const surface = document.createElement('div');
  const packets: unknown[][] = [];
  const abort = new AbortController();
  const touch = new PointerTouch(
    surface,
    () => ({ left: 0, top: 0, width: 100, height: 100 }),
    () => true,
    () => {},
    (packet) => packets.push(packet),
    abort.signal,
  );
  try {
    surface.dispatchEvent(
      new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 10, clientY: 10 }),
    );
    for (let i = 0; i < 130; i++)
      surface.dispatchEvent(
        new PointerEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 10 + i / 10, clientY: 10 }),
      );
    surface.dispatchEvent(
      new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 1, clientX: 23, clientY: 10 }),
    );
    vi.advanceTimersByTime(40);
    expect(packets).toHaveLength(1);
    expect(packets[0]).toHaveLength(132);
    expect(packets[0]![0]).toMatchObject({ kind: 'start', id: 1 });
    expect(packets[0]!.at(-1)).toMatchObject({ kind: 'end', id: 1 });
  } finally {
    touch.cancel();
    abort.abort();
    vi.useRealTimers();
  }
});
