// @vitest-environment jsdom
import { POINTER_CONTROLS_CAPABILITY, type ActionFrame } from '@ogm/contracts/input';
import { expect, it, vi } from 'vitest';

import { connectExternalPointer } from './pointer.js';
import { createDomTouchSink } from './touch.js';

it('forwards each contact in order and releases contacts when input is discarded', () => {
  let consume!: (frames: ActionFrame[], tick: number, applied: boolean) => void;
  const runtime = {
    host: { capabilities: new Set([POINTER_CONTROLS_CAPABILITY, 'host.pointerTouch.v1']) },
    localPlayerIndex: 0,
    onHostInputConsumed(listener: typeof consume) {
      consume = listener;
      return () => {};
    },
  };
  const receiveTouch = vi.fn();
  const dispose = connectExternalPointer(runtime, {
    controls: { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' },
    disableNativeReaders: () => () => {},
    receive: vi.fn(),
    receiveTouch,
  });
  const event = (kind: 'start' | 'move', id: number, x: number) => ({
    playerIndex: 0,
    tick: 1,
    source: 'touch' as const,
    actions: {},
    touches: [{ kind, id, position: { x, y: 0.5 } }],
  });
  consume([event('start', 1, 0.1), event('start', 2, 0.9), event('move', 1, 0.3)], 1, true);
  consume([], 2, false);
  expect(receiveTouch.mock.calls.map(([value]) => value)).toEqual([
    { kind: 'start', id: 1, position: { x: 0.1, y: 0.5 } },
    { kind: 'start', id: 2, position: { x: 0.9, y: 0.5 } },
    { kind: 'move', id: 1, position: { x: 0.3, y: 0.5 } },
    { kind: 'cancel', id: 1, position: { x: 0.3, y: 0.5 } },
    { kind: 'cancel', id: 2, position: { x: 0.9, y: 0.5 } },
  ]);
  dispose();
});

it('forwards contacts from a control set without a pointer, whatever its other actions say', () => {
  let consume!: (frames: ActionFrame[], tick: number, applied: boolean) => void;
  const runtime = {
    host: { capabilities: new Set([POINTER_CONTROLS_CAPABILITY, 'host.pointerTouch.v1']) },
    localPlayerIndex: 0,
    onHostInputConsumed(listener: typeof consume) {
      consume = listener;
      return () => {};
    },
  };
  const receive = vi.fn();
  const receiveTouch = vi.fn();
  connectExternalPointer(runtime, {
    controls: () => undefined,
    disableNativeReaders: () => () => {},
    receive,
    receiveTouch,
  });
  const frame = { playerIndex: 0, tick: 1, actions: { move: { x: 0, y: -1 } } };
  const start = { kind: 'start' as const, id: 4, position: { x: 0.25, y: 0.5 } };
  consume([{ ...frame, source: 'touch', touches: [start] }], 1, true);
  consume([{ ...frame, source: 'gamepad' }], 2, true);
  expect(receiveTouch.mock.calls).toEqual([[start]]);
  consume([{ ...frame, source: 'touch', cancelPending: true }], 3, true);
  expect(receiveTouch).toHaveBeenLastCalledWith({ ...start, kind: 'cancel' });
  expect(receive).not.toHaveBeenCalled();
});

it('does not emit a second cancellation when disposal occurs inside a touch callback', () => {
  let consume!: (frames: ActionFrame[], tick: number, applied: boolean) => void;
  const runtime = {
    host: { capabilities: new Set([POINTER_CONTROLS_CAPABILITY, 'host.pointerTouch.v1']) },
    localPlayerIndex: 0,
    onHostInputConsumed(listener: typeof consume) {
      consume = listener;
      return () => {};
    },
  };
  const kinds: string[] = [];
  const dispose = connectExternalPointer(runtime, {
    controls: { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' },
    disableNativeReaders: () => () => {},
    receive: vi.fn(),
    receiveTouch: (contact) => {
      kinds.push(contact.kind);
      if (contact.kind === 'cancel') dispose();
    },
  });
  consume(
    [
      {
        playerIndex: 0,
        tick: 1,
        source: 'touch',
        actions: {},
        touches: [{ kind: 'start', id: 1, position: { x: 0.5, y: 0.5 } }],
      },
    ],
    1,
    true,
  );
  consume([], 2, false);
  expect(kinds).toEqual(['start', 'cancel']);
});

it('keeps contacts active when the same touch source also uses an overlay button', () => {
  let consume!: (frames: ActionFrame[], tick: number, applied: boolean) => void;
  const runtime = {
    host: { capabilities: new Set([POINTER_CONTROLS_CAPABILITY, 'host.pointerTouch.v1']) },
    localPlayerIndex: 0,
    onHostInputConsumed(listener: typeof consume) {
      consume = listener;
      return () => {};
    },
  };
  const receiveTouch = vi.fn();
  const receive = vi.fn();
  const dispose = connectExternalPointer(runtime, {
    controls: { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' },
    disableNativeReaders: () => () => {},
    receive,
    receiveTouch,
  });
  consume(
    [
      {
        playerIndex: 0,
        tick: 1,
        source: 'touch',
        actions: {},
        touches: [{ kind: 'start', id: 1, position: { x: 0.2, y: 0.4 } }],
      },
      { playerIndex: 0, tick: 1, source: 'touch', actions: { position: { x: 0.5, y: 0.5 }, primary: true } },
      {
        playerIndex: 0,
        tick: 1,
        source: 'touch',
        actions: {},
        touches: [{ kind: 'move', id: 1, position: { x: 0.4, y: 0.5 } }],
      },
    ],
    1,
    true,
  );
  expect(receiveTouch.mock.calls.map(([value]) => value.kind)).toEqual(['start', 'move']);
  expect(receive).toHaveBeenCalledWith(expect.objectContaining({ kind: 'down', button: 0 }));
  dispose();
});

it('uses the currently selected pointer set and retires its held buttons when the set changes', () => {
  let consume!: (frames: ActionFrame[], tick: number, applied: boolean) => void;
  const runtime = {
    host: { capabilities: new Set([POINTER_CONTROLS_CAPABILITY]) },
    localPlayerIndex: 0,
    onHostInputConsumed(listener: typeof consume) {
      consume = listener;
      return () => {};
    },
  };
  const gameplay = { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' };
  const menu = { position: 'menuCursor', primary: 'select', secondary: 'back', drag: 'menuDrag', zoom: 'menuZoom' };
  let selected = gameplay;
  const receive = vi.fn();
  const dispose = connectExternalPointer(runtime, {
    controls: () => selected,
    disableNativeReaders: () => {},
    receive,
  });
  consume(
    [{ playerIndex: 0, tick: 1, source: 'touch', actions: { cursor: { x: 0.2, y: 0.2 }, click: true } }],
    1,
    true,
  );
  selected = menu;
  consume(
    [{ playerIndex: 0, tick: 2, source: 'touch', actions: { menuCursor: { x: 0.8, y: 0.8 }, select: true } }],
    2,
    true,
  );
  expect(receive.mock.calls.map(([event]) => event.kind)).toEqual(['move', 'down', 'cancel', 'move', 'down']);
  dispose();
});

it('reconstructs DOM touch lists without collapsing a pinch or twist into one pointer', () => {
  class FakeTouch {
    constructor(init: object) {
      Object.assign(this, init);
    }
  }
  class FakeTouchEvent extends Event {
    touches: unknown[];
    changedTouches: unknown[];
    constructor(type: string, init: EventInit & { touches: unknown[]; changedTouches: unknown[] }) {
      super(type, init);
      this.touches = init.touches;
      this.changedTouches = init.changedTouches;
    }
  }
  vi.stubGlobal('Touch', FakeTouch);
  vi.stubGlobal('TouchEvent', FakeTouchEvent);
  try {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 200, 100));
    const events: { type: string; touches: unknown[]; changed: unknown[] }[] = [];
    for (const type of ['touchstart', 'touchmove', 'touchend']) {
      canvas.addEventListener(type, (event) => {
        const touch = event as unknown as FakeTouchEvent;
        // SDL's Emscripten handler annotates changed Touch objects during dispatch.
        for (const changed of touch.changedTouches) Object.assign(changed as object, { isChanged: true });
        events.push({ type, touches: touch.touches, changed: touch.changedTouches });
      });
    }
    const receive = createDomTouchSink(canvas);
    receive({ kind: 'start', id: 1, position: { x: 0.1, y: 0.1 } });
    receive({ kind: 'start', id: 2, position: { x: 0.8, y: 0.8 } });
    receive({ kind: 'move', id: 1, position: { x: 0.2, y: 0.3 } });
    receive({ kind: 'end', id: 2, position: { x: 0.8, y: 0.8 } });
    expect(events.map((event) => [event.type, event.touches.length])).toEqual([
      ['touchstart', 1],
      ['touchstart', 2],
      ['touchmove', 2],
      ['touchend', 1],
    ]);
    expect(events[2]!.changed[0]).toMatchObject({ identifier: 1, clientX: 140, clientY: 80 });
    expect(events[2]!.touches.find((value) => (value as { identifier: number }).identifier === 2)).not.toHaveProperty(
      'isChanged',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('delivers the same touch lists in a browser that refuses to construct Touch and TouchEvent', () => {
  // Desktop WebKit: both interfaces exist, and `new` throws. The error used to close the running game.
  class Illegal {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
  }
  vi.stubGlobal('Touch', Illegal);
  vi.stubGlobal('TouchEvent', Illegal);
  try {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 200, 100));
    const events: { type: string; ids: number[]; changed: object }[] = [];
    for (const type of ['touchstart', 'touchmove', 'touchend'])
      canvas.addEventListener(type, (event) => {
        const { touches, changedTouches } = event as unknown as { touches: Touch[]; changedTouches: Touch[] };
        events.push({ type, ids: touches.map(({ identifier }) => identifier), changed: changedTouches[0]! });
      });
    const receive = createDomTouchSink(canvas);
    receive({ kind: 'start', id: 1, position: { x: 0.1, y: 0.1 } });
    receive({ kind: 'start', id: 2, position: { x: 0.8, y: 0.8 } });
    receive({ kind: 'move', id: 1, position: { x: 0.2, y: 0.3 } });
    receive({ kind: 'end', id: 2, position: { x: 0.8, y: 0.8 } });
    expect(events.map(({ type, ids }) => [type, ids])).toEqual([
      ['touchstart', [1]],
      ['touchstart', [1, 2]],
      ['touchmove', [1, 2]],
      ['touchend', [1]],
    ]);
    expect(events[2]!.changed).toMatchObject({ identifier: 1, target: canvas, clientX: 140, clientY: 80, pageX: 140 });
  } finally {
    vi.unstubAllGlobals();
  }
});
