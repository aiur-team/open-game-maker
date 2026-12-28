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

function stickOverlay(coarse = true, touchEvents = true) {
  const layer = document.createElement('div');
  document.body.append(layer);
  const frames: ActionFrame[] = [];
  const onTouchInput = vi.fn();
  const overlay = new TouchOverlay({
    layer,
    playerIndex: 0,
    onFrame: (frame) => frames.push(frame),
    onTouchInput,
    touch: 'tap',
    coarsePointer: () => coarse,
    pointerRect: () => ({ left: 100, top: 50, width: 200, height: 100 }),
    inputs: {
      actions: { move: 'stick', back: 'button' },
      controls: {
        gameplay: {
          layout: 'stick',
          stick: 'move',
          touchEvents,
          buttons: [{ action: 'back', icon: 'back', label: 'Back', behavior: 'tap' }],
        },
        menu: { layout: 'tap', buttons: [{ action: 'back', icon: 'back', label: 'Back', behavior: 'tap' }] },
      },
    },
  });
  const surface = () => layer.querySelector<HTMLElement>('[data-ogm-touch-surface]');
  const point = (target: Element, type: string, pointerId: number, x: number, y: number, pointerType = 'touch') =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, pointerId, clientX: x, clientY: y }));
  const close = () => {
    overlay.dispose();
    layer.remove();
  };
  return { layer, frames, overlay, surface, point, close };
}

it('forwards touches on the game beside a held stick, on the stick frames while it moves', () => {
  vi.useFakeTimers();
  const { layer, frames, surface, point, close } = stickOverlay();
  try {
    expect(layer.firstElementChild).toBe(surface());
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 1, 40, 200);
    point(zone, 'pointermove', 1, 90, 200);
    frames.length = 0;
    point(surface()!, 'pointerdown', 2, 120, 60);
    expect(frames).toEqual([]);
    point(zone, 'pointermove', 1, 40, 150);
    vi.advanceTimersByTime(40);
    const start = { kind: 'start', id: 2, position: { x: 0.1, y: 0.1 } };
    expect(frames).toMatchObject([{ source: 'touch', actions: { move: { x: 0, y: -1 } }, touches: [start] }]);
    point(surface()!, 'pointerup', 2, 140, 70);
    vi.advanceTimersByTime(40);
    const end = { kind: 'end', id: 2, position: { x: 0.2, y: 0.2 } };
    expect(frames.slice(1)).toMatchObject([{ actions: { move: { x: 0, y: -1 } }, touches: [end] }]);
  } finally {
    close();
    vi.useRealTimers();
  }
});

it('keeps the moves of a fast screen under the bridge limit, which would drop the frame that ends a touch', () => {
  vi.useFakeTimers();
  const { layer, frames, surface, point, close } = stickOverlay();
  try {
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 1, 40, 200);
    frames.length = 0;
    /* One second at 250 Hz, the last move straight up. */
    for (let i = 1; i <= 250; i++) {
      point(zone, 'pointermove', 1, i === 250 ? 40 : 90, i === 250 ? 150 : 200);
      if (i === 100) point(surface()!, 'pointerdown', 2, 120, 60);
      if (i === 150) point(surface()!, 'pointerup', 2, 120, 60);
      vi.advanceTimersByTime(4);
    }
    vi.advanceTimersByTime(16);
    /* A game built on an older core still drops what the app sends past 120 messages a second. */
    expect(frames.length).toBeLessThan(120 * 0.6);
    expect(frames.at(-1)?.actions).toMatchObject({ move: { x: 0, y: -1 } });
    expect(frames.flatMap((frame) => frame.touches ?? []).map(({ kind }) => kind)).toEqual(['start', 'end']);
  } finally {
    close();
    vi.useRealTimers();
  }
});

it('gives the game a tap on the area of the stick, but never a touch that steers or stays', () => {
  vi.useFakeTimers();
  const { layer, frames, overlay, point, close } = stickOverlay();
  const contacts = () => frames.splice(0).flatMap((frame) => frame.touches ?? []);
  try {
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 1, 120, 60);
    vi.advanceTimersByTime(80);
    point(zone, 'pointerup', 1, 121, 60);
    vi.advanceTimersByTime(40);
    expect(contacts()).toEqual([{ kind: 'start', id: 1, position: { x: 0.105, y: 0.1 } }]);
    vi.advanceTimersByTime(200);
    expect(contacts()).toEqual([{ kind: 'end', id: 1, position: { x: 0.105, y: 0.1 } }]);

    point(zone, 'pointerdown', 2, 120, 60);
    point(zone, 'pointermove', 2, 150, 60);
    point(zone, 'pointerup', 2, 120, 60);
    point(zone, 'pointerdown', 3, 120, 60);
    vi.advanceTimersByTime(600);
    point(zone, 'pointerup', 3, 120, 60);
    vi.advanceTimersByTime(200);
    expect(contacts()).toEqual([]);

    point(zone, 'pointerdown', 4, 120, 60);
    point(zone, 'pointerup', 4, 120, 60);
    overlay.setEnabled(false);
    vi.advanceTimersByTime(200);
    expect(contacts().map(({ kind, id }) => [kind, id])).toEqual([
      ['start', 4],
      ['cancel', 4],
    ]);
  } finally {
    close();
    vi.useRealTimers();
  }
});

it('keeps a touch that reuses the id of a tap on the stick that is still ending', () => {
  vi.useFakeTimers();
  const { layer, frames, surface, point, close } = stickOverlay();
  const contacts = () => frames.splice(0).flatMap((frame) => (frame.touches ?? []).map(({ kind, id }) => [kind, id]));
  try {
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 0, 120, 60);
    point(zone, 'pointerup', 0, 120, 60);
    vi.advanceTimersByTime(60);
    expect(contacts()).toEqual([['start', 0]]);
    point(surface()!, 'pointerdown', 0, 200, 80);
    vi.advanceTimersByTime(300);
    expect(contacts()).toEqual([
      ['end', 0],
      ['start', 0],
    ]);
    point(surface()!, 'pointerup', 0, 200, 80);
    vi.advanceTimersByTime(40);
    expect(contacts()).toEqual([['end', 0]]);
  } finally {
    close();
    vi.useRealTimers();
  }
});

it('keeps a tap on the stick from a game that did not ask for touches', () => {
  vi.useFakeTimers();
  const { layer, frames, surface, point, close } = stickOverlay(true, false);
  try {
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 1, 120, 60);
    vi.advanceTimersByTime(80);
    point(zone, 'pointerup', 1, 120, 60);
    vi.advanceTimersByTime(300);
    expect(surface()).toBeNull();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter(({ actions, touches }) => touches || actions.back)).toEqual([]);
  } finally {
    close();
    vi.useRealTimers();
  }
});

it('takes a pen on the game like a finger', () => {
  const { frames, overlay, surface, point, close } = stickOverlay();
  try {
    point(surface()!, 'pointerdown', 5, 120, 60, 'pen');
    point(surface()!, 'pointerup', 5, 140, 70, 'pen');
    overlay.setEnabled(false);
    expect(frames.flatMap((frame) => frame.touches ?? [])).toEqual([
      { kind: 'start', id: 5, position: { x: 0.1, y: 0.1 } },
      { kind: 'end', id: 5, position: { x: 0.2, y: 0.2 } },
    ]);
  } finally {
    close();
  }
});

it('keeps passing touches to the game when the player has a controller layout of their own', () => {
  const { layer, overlay, surface, close } = stickOverlay();
  try {
    const set = { layout: 'stick' as const, stick: 'move', stickMode: 'fixed' as const, buttons: [] };
    overlay.setControllerLayout({ version: 1, set });
    expect(layer.querySelector('[data-action="back"]')).toBeNull();
    expect(surface()).not.toBeNull();
  } finally {
    close();
  }
});

it.each([
  ['the game pauses', (overlay: TouchOverlay) => overlay.setEnabled(false)],
  ['the game changes its controls', (overlay: TouchOverlay) => overlay.setLayout('menu')],
  ['the player picks up a controller', (overlay: TouchOverlay) => overlay.noteGamepadInput()],
])('releases the stick and every touch on the game when %s', (_when, stop) => {
  const { layer, frames, overlay, surface, point, close } = stickOverlay();
  try {
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 1, 40, 200);
    point(zone, 'pointermove', 1, 90, 200);
    const held = surface()!;
    point(held, 'pointerdown', 2, 120, 60);
    point(held, 'pointerdown', 3, 200, 100);
    stop(overlay);
    expect(frames.flatMap((frame) => frame.touches ?? []).map(({ kind, id }) => [kind, id])).toEqual([
      ['start', 2],
      ['start', 3],
      ['cancel', 2],
      ['cancel', 3],
    ]);
    expect(frames.at(-1)).toMatchObject({ cancelPending: true, actions: { move: { x: 0, y: 0 } } });
    expect(surface()?.isConnected && !layer.hidden).toBeFalsy();
    frames.length = 0;
    point(held, 'pointermove', 2, 130, 60);
    point(held, 'pointerup', 2, 130, 60);
    expect(frames.flatMap((frame) => frame.touches ?? [])).toEqual([]);
  } finally {
    close();
  }
});

it('leaves the mouse to the game, and takes touches again once a finger is back', () => {
  const { overlay, surface, point, close } = stickOverlay(false);
  try {
    overlay.setOnScreenControls('show');
    expect(surface()).toBeNull();
    overlay.noteTouchInput();
    expect(surface()).not.toBeNull();
    point(surface()!, 'pointermove', 9, 120, 60, 'mouse');
    expect(surface()).toBeNull();
    overlay.noteTouchInput();
    expect(surface()).not.toBeNull();
  } finally {
    close();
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

it('keeps a touch that starts in the bars beside the picture from the game', () => {
  const { frames, overlay, surface, point, close } = stickOverlay();
  try {
    /* The picture is at 100..300 by 50..150. */
    for (const [x, y] of [
      [50, 100],
      [350, 60],
      [200, 20],
      [200, 180],
    ] as const) {
      point(surface()!, 'pointerdown', 7, x, y);
      point(surface()!, 'pointermove', 7, 200, 100);
      point(surface()!, 'pointerup', 7, 200, 100);
    }
    /* One that started on the picture may leave it. */
    point(surface()!, 'pointerdown', 8, 200, 100);
    point(surface()!, 'pointermove', 8, 350, 100);
    overlay.setEnabled(false);
    expect(frames.flatMap((frame) => frame.touches ?? []).map(({ kind, id }) => [kind, id])).toEqual([
      ['start', 8],
      ['move', 8],
      ['cancel', 8],
    ]);
  } finally {
    close();
  }
});

it('gives the game the tap of a second finger on the area while the first one steers', () => {
  vi.useFakeTimers();
  const { layer, frames, point, close } = stickOverlay();
  const contacts = () => frames.splice(0).flatMap((frame) => (frame.touches ?? []).map(({ kind, id }) => [kind, id]));
  try {
    const zone = layer.querySelector('[data-ogm-stick-zone="move"]')!;
    point(zone, 'pointerdown', 1, 120, 60);
    point(zone, 'pointermove', 1, 170, 60);
    frames.length = 0;
    point(zone, 'pointerdown', 2, 200, 80);
    vi.advanceTimersByTime(80);
    point(zone, 'pointerup', 2, 201, 80);
    vi.advanceTimersByTime(300);
    expect(contacts()).toEqual([
      ['start', 2],
      ['end', 2],
    ]);
    /* One that wanders off, or stays, is no tap. The first finger still steers. */
    point(zone, 'pointerdown', 3, 200, 80);
    point(zone, 'pointermove', 3, 240, 80);
    point(zone, 'pointerup', 3, 200, 80);
    point(zone, 'pointerdown', 4, 200, 80);
    vi.advanceTimersByTime(600);
    point(zone, 'pointerup', 4, 200, 80);
    point(zone, 'pointermove', 1, 120, 10);
    vi.advanceTimersByTime(40);
    expect(frames.at(-1)?.actions).toMatchObject({ move: { x: 0, y: -1 } });
    expect(contacts()).toEqual([]);
  } finally {
    close();
    vi.useRealTimers();
  }
});
