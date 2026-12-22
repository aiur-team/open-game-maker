// @vitest-environment jsdom
import { POINTER_CONTROLS_CAPABILITY, type ActionFrame } from '@ogm/contracts/input';
import { describe, expect, it, vi } from 'vitest';

import { connectExternalPointer, createDomPointerSink, type ExternalPointerEvent } from './pointer.js';

type Consume = (frames: ActionFrame[], tick: number, applied: boolean) => void;
const controls = { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' };
const center = { x: 0.5, y: 0.5 };

function fixture(supported = true) {
  let consume: Consume | undefined;
  const unsubscribe = vi.fn();
  const runtime = {
    host: { capabilities: new Set(supported ? [POINTER_CONTROLS_CAPABILITY] : []) },
    localPlayerIndex: 0,
    onHostInputConsumed: vi.fn((listener: Consume) => {
      consume = listener;
      return unsubscribe;
    }),
  };
  const action = (actions: ActionFrame['actions'], extra: Partial<ActionFrame> = {}) =>
    ({
      playerIndex: 0,
      tick: 1,
      source: 'gamepad',
      actions: { position: center, ...actions },
      ...extra,
    }) satisfies ActionFrame;
  return {
    runtime,
    unsubscribe,
    action,
    step: (frames: ActionFrame[], applied = true) => consume?.(frames, 1, applied),
  };
}

describe('external pointer adapter', () => {
  it('replays one engine path with the correct button ownership across drag and cancellation', () => {
    const { runtime, action, step, unsubscribe } = fixture();
    const restore = vi.fn();
    const disableNativeReaders = vi.fn(() => restore);
    const events: ExternalPointerEvent[] = [];
    const dispose = connectExternalPointer(runtime, {
      controls,
      disableNativeReaders,
      receive: (event) => events.push(event),
    });
    expect(disableNativeReaders.mock.invocationCallOrder[0]).toBeLessThan(
      runtime.onHostInputConsumed.mock.invocationCallOrder[0]!,
    );
    expect(runtime.onHostInputConsumed).toHaveBeenCalledOnce();

    step([
      action({ primary: true }),
      action({ primary: true, drag: true, position: { x: 2, y: 1 } }),
      action({ drag: true, position: { x: 1, y: 1 } }),
      action({ position: { x: 1, y: 1 } }, { cancelPending: true }),
      action({}, { cancelPending: true }),
      action({ secondary: true }, { playerIndex: 1 }),
    ]);
    expect(events.map(({ kind, button, buttons }) => [kind, button, buttons])).toEqual([
      ['down', 0, 1],
      ['move', -1, 1],
      ['cancel', -1, 0],
    ]);
    expect(events[1]?.position).toEqual({ x: 1, y: 1 });

    step([action({ secondary: true }), action({ zoom: -3 }), action({})]);
    expect(events.slice(-3).map(({ kind, button, buttons }) => [kind, button, buttons])).toEqual([
      ['down', 2, 2],
      ['up', 2, 0],
      ['zoom', -1, 0],
    ]);
    step([action({ primary: true })]);
    step([], false);
    expect(events.at(-1)).toMatchObject({ kind: 'cancel', releasedButtons: 1 });
    dispose();
    dispose();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('rejects a host without the capability before changing native readers', () => {
    const { runtime } = fixture(false);
    const disableNativeReaders = vi.fn();
    expect(() => connectExternalPointer(runtime, { controls, disableNativeReaders, receive: vi.fn() })).toThrow(
      /host with pointer controls/,
    );
    expect(disableNativeReaders).not.toHaveBeenCalled();
    expect(runtime.onHostInputConsumed).not.toHaveBeenCalled();
  });

  it.each(['down', 'cancel'] as const)('stops draining when the engine disposes during %s', (disposeOn) => {
    const { runtime, action, step, unsubscribe } = fixture();
    const restore = vi.fn();
    const events: string[] = [];
    const dispose = connectExternalPointer(runtime, {
      controls,
      disableNativeReaders: () => restore,
      receive: ({ kind }) => {
        events.push(kind);
        if (kind === disposeOn) dispose();
      },
    });

    step([action({ primary: true }), action({}, { cancelPending: true }), action({ secondary: true, zoom: 1 })]);

    expect(events).toEqual(['down', 'cancel']);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('uses the selected DOM event family and transforms into target coordinates', () => {
    const board = document.createElement('canvas');
    vi.spyOn(board, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 800, 400));
    const mouse = vi.fn();
    const pointer = vi.fn();
    board.addEventListener('mousedown', mouse);
    board.addEventListener('pointerdown', pointer);
    createDomPointerSink(board, 'mouse')({ kind: 'down', button: 2, buttons: 2, position: center });
    expect(mouse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ clientX: 500, clientY: 300, button: 2, buttons: 2 }),
    );
    expect(pointer).not.toHaveBeenCalled();
  });
});

it('releases each held mouse button in order with the remaining buttons mask', () => {
  const board = document.createElement('canvas');
  const releases: { button: number; buttons: number }[] = [];
  board.addEventListener('mouseup', (event) => releases.push({ button: event.button, buttons: event.buttons }));
  createDomPointerSink(
    board,
    'mouse',
  )({ kind: 'cancel', button: -1, buttons: 0, releasedButtons: 3, position: center });
  expect(releases).toEqual([
    { button: 0, buttons: 2 },
    { button: 2, buttons: 0 },
  ]);
});
