import { POINTER_CONTROLS_CAPABILITY, type ActionFrame, type ActionValue } from '@ogm/contracts/input';
import { expect, it, vi } from 'vitest';

import { RuntimeImpl } from '../core/runtime.js';
import { adapter, launch, manifest, message } from './boot-test-fixture.js';
import type { ExternalGameAdapter } from './boot.js';

const pointer = { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' };

async function start(playerIndex = 0, canvas?: HTMLCanvasElement, configure?: (engine: ExternalGameAdapter) => void) {
  const fixture = adapter();
  const events: [string, ActionValue, number][] = [];
  for (const action of ['position', 'primary', 'secondary', 'drag', 'zoom', 'go', 'start']) {
    fixture.engine.input.bindings[action] = vi.fn((value, player) => events.push([action, value, player]));
  }
  const declared = {
    ...manifest(),
    controlBindings: { Space: 'primary' },
    inputs: {
      // The button deliberately precedes position: a down must still use the new position.
      actions: {
        primary: 'button' as const,
        secondary: 'button' as const,
        drag: 'button' as const,
        zoom: 'axis' as const,
        position: 'stick' as const,
        go: 'button' as const,
        start: 'button' as const,
      },
      controls: { gameplay: { layout: 'tap' as const, kind: 'pointer' as const, buttons: [], pointer } },
    },
  };
  configure?.(fixture.engine);
  const runtime = await launch(fixture.engine, false, declared, canvas, [POINTER_CONTROLS_CAPABILITY], playerIndex);
  return { ...fixture, runtime: runtime as RuntimeImpl<unknown, unknown>, events };
}

function frame(x: number, primary: boolean, extra: Partial<ActionFrame> = {}): ActionFrame {
  return {
    playerIndex: 0,
    tick: 1,
    source: 'gamepad',
    ...extra,
    actions: { position: { x, y: 0.2 }, primary, secondary: false, drag: false, zoom: 0, ...extra.actions },
  };
}

it('delivers every pointer position and button transition before merged non-pointer actions', async () => {
  const { runtime, events } = await start();
  try {
    message('input.frame', frame(0.1, true, { actions: { go: true } }));
    message('input.frame', frame(0.8, false, { actions: { go: true } }));
    message('input.frame', frame(0.7, true, { actions: { go: true } }));
    message('input.frame', frame(0.6, false, { actions: { go: true } }));
    runtime.clock.advance(20);
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['position', { x: 0.1, y: 0.2 }, 0],
      ['primary', true, 0],
      ['position', { x: 0.8, y: 0.2 }, 0],
      ['primary', false, 0],
      ['position', { x: 0.7, y: 0.2 }, 0],
      ['primary', true, 0],
      ['position', { x: 0.6, y: 0.2 }, 0],
      ['primary', false, 0],
      ['go', true, 0],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('retires held pointer actions immediately during catch-up without clearing other or later input', async () => {
  const { runtime, engine, events } = await start();
  const primary = engine.input.bindings.primary!;
  let changed = false;
  engine.input.bindings.primary = (value, player) => {
    primary(value, player);
    if (value === true && !changed) {
      changed = true;
      runtime.host.controls?.set({ layout: 'menu' });
    }
  };
  try {
    message('input.frame', frame(0.1, true, { source: 'gamepad', actions: { go: true } }));
    message('input.frame', frame(0.2, true, { source: 'touch', actions: { go: true } }));
    runtime.clock.advance(50);
    expect(events.filter(([name]) => name === 'primary')).toEqual([
      ['primary', true, 0],
      ['primary', false, 0],
    ]);
    expect(events).toContainEqual(['go', true, 0]);
    message('input.frame', { playerIndex: 0, tick: 2, source: 'touch', actions: { primary: true, go: true } });
    runtime.clock.advance(20);
    expect(events.filter(([name]) => name === 'primary').at(-1)).toEqual(['primary', true, 0]);
  } finally {
    runtime.dispose();
  }
});

it('orders a pointer held during asynchronous engine startup', async () => {
  let finish!: () => void;
  const { runtime, events } = await start(0, undefined, (engine) => {
    engine.start = () => new Promise<void>((resolve) => (finish = resolve));
  });
  try {
    message('input.frame', frame(0, true, { actions: { position: { x: 0, y: 0 } } }));
    runtime.clock.advance(20);
    expect(events).toEqual([]);
    finish();
    await Promise.resolve();
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['position', { x: 0, y: 0 }, 0],
      ['primary', true, 0],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('cancels a held pointer on layout cancellation or a local input hold', async () => {
  const { runtime, events } = await start();
  try {
    message('input.frame', frame(0.1, true));
    runtime.clock.advance(20);
    message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', cancelPending: true, actions: {} });
    runtime.clock.advance(20);
    expect(events.at(-1)).toEqual(['primary', false, 0]);
    message('input.frame', frame(0.2, true));
    runtime.clock.advance(20);
    runtime.setLocalInputHeld(true, true);
    expect(events.at(-1)).toEqual(['primary', false, 0]);
    const count = events.length;
    const raw = vi.fn();
    const consumed = vi.fn();
    runtime.onRawHostInput(raw);
    runtime.onHostInputConsumed(consumed);
    const held = frame(0.3, true);
    runtime.acceptHostFrame(held);
    expect(raw).toHaveBeenCalledExactlyOnceWith(held);
    expect(consumed).toHaveBeenCalledWith([held], runtime.clock.tick, false);
    runtime.inject(frame(0.3, true));
    runtime.clock.advance(20);
    expect(events).toHaveLength(count);
  } finally {
    runtime.dispose();
  }
});

it('cancels a held pointer before accepting a different pointer source', async () => {
  const { runtime, events } = await start();
  try {
    message('input.frame', frame(0.1, true));
    message('input.frame', frame(0.8, false, { source: 'touch' }));
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['position', { x: 0.1, y: 0.2 }, 0],
      ['primary', true, 0],
      ['primary', false, 0],
      ['position', { x: 0.8, y: 0.2 }, 0],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('preserves replay input and the local pointer seat', async () => {
  const { runtime, events } = await start(1);
  try {
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { primary: true } });
    message('input.frame', frame(0.2, true, { playerIndex: 1 }));
    runtime.clock.advance(20);
    expect(events.filter(([, , player]) => player === 1)).toEqual([
      ['position', { x: 0.2, y: 0.2 }, 1],
      ['primary', true, 1],
    ]);
    expect(events).toContainEqual(['primary', true, 0]);
    expect(events.some(([name, , player]) => name === 'position' && player === 0)).toBe(false);
    runtime.setLocalInputHeld(true, true);
    runtime.setInputReplay(true);
    runtime.inject(frame(0.4, true, { playerIndex: 1 }));
    runtime.inject(frame(0.5, false, { playerIndex: 1 }));
    runtime.clock.advance(20);
    expect(events.slice(-4)).toEqual([
      ['position', { x: 0.4, y: 0.2 }, 1],
      ['primary', true, 1],
      ['position', { x: 0.5, y: 0.2 }, 1],
      ['primary', false, 1],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('sends an initial top-left position before pressing', async () => {
  const { runtime, events } = await start();
  try {
    message('input.frame', frame(0, true, { actions: { position: { x: 0, y: 0 } } }));
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['position', { x: 0, y: 0 }, 0],
      ['primary', true, 0],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('stops dispatching pointer actions as soon as a binding disposes the game', async () => {
  const { runtime, engine } = await start();
  const button = vi.fn();
  engine.input.bindings.primary = button;
  engine.input.bindings.position = () => runtime.dispose();
  message('input.frame', frame(0.1, true));
  runtime.clock.advance(20);
  expect(engine.dispose).toHaveBeenCalledOnce();
  expect(button).not.toHaveBeenCalled();
});

it('keeps another player’s ordinary action when a separate layout uses it for pointer controls', async () => {
  const { engine } = adapter();
  const otherPlayer = vi.fn();
  engine.input.bindings = {
    go: vi.fn(),
    start: vi.fn(),
    position: vi.fn(),
    primary: otherPlayer,
    secondary: vi.fn(),
    drag: vi.fn(),
    zoom: vi.fn(),
  };
  const declared = {
    ...manifest(),
    inputs: {
      actions: {
        go: 'button' as const,
        start: 'button' as const,
        position: 'stick' as const,
        primary: 'button' as const,
        secondary: 'button' as const,
        drag: 'button' as const,
        zoom: 'axis' as const,
      },
      controls: {
        gameplay: { layout: 'tap' as const, buttons: [] },
        menu: { layout: 'tap' as const, kind: 'pointer' as const, buttons: [], pointer },
      },
    },
  };
  const runtime = await launch(engine, false, declared, undefined, [POINTER_CONTROLS_CAPABILITY]);
  try {
    message('input.frame', { playerIndex: 1, tick: 1, source: 'gamepad', actions: { primary: true } });
    runtime.clock.advance(20);
    expect(otherPlayer).toHaveBeenCalledExactlyOnceWith(true, 1);
  } finally {
    runtime.dispose();
  }
});

it('uses ordered pointer delivery only in the selected control layout', async () => {
  const { engine, action } = adapter();
  const position = vi.fn();
  engine.input.bindings = { ...engine.input.bindings, position, secondary: vi.fn(), drag: vi.fn(), zoom: vi.fn() };
  const declared = {
    ...manifest(),
    inputs: {
      actions: {
        go: 'button' as const,
        start: 'button' as const,
        position: 'stick' as const,
        secondary: 'button' as const,
        drag: 'button' as const,
        zoom: 'axis' as const,
      },
      controls: {
        gameplay: { layout: 'tap' as const, buttons: [] },
        menu: { layout: 'tap' as const, kind: 'pointer' as const, buttons: [], pointer: { ...pointer, primary: 'go' } },
      },
    },
  };
  const runtime = await launch(engine, false, declared, undefined, [POINTER_CONTROLS_CAPABILITY]);
  try {
    const send = (source: 'gamepad' | 'touch', actions: ActionFrame['actions']) =>
      message('input.frame', { playerIndex: 0, tick: 1, source, actions });
    send('gamepad', { go: true });
    runtime.clock.advance(20);
    send('touch', { go: true });
    send('touch', { go: false });
    runtime.clock.advance(20);
    expect(action.mock.calls).toEqual([[true, 0]]);
    send('gamepad', { go: false });
    runtime.clock.advance(20);
    runtime.host.controls?.set({ layout: 'menu' });
    send('touch', { position: { x: 0.1, y: 0.2 }, go: true });
    send('touch', { position: { x: 0.8, y: 0.2 }, go: false });
    runtime.clock.advance(20);
    expect(action.mock.calls).toEqual([
      [true, 0],
      [false, 0],
      [true, 0],
      [false, 0],
    ]);
    expect(position.mock.calls).toEqual([
      [{ x: 0.1, y: 0.2 }, 0],
      [{ x: 0.8, y: 0.2 }, 0],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('retains local keyboard bindings that share pointer action names', async () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const { runtime, events } = await start(0, canvas);
  try {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    runtime.clock.advance(20);
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['primary', true, 0],
      ['primary', false, 0],
    ]);
  } finally {
    runtime.dispose();
    canvas.remove();
  }
});

it('combines a held keyboard button with host pointer transitions without duplicate presses', async () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const { runtime, events } = await start(0, canvas);
  try {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    message('input.frame', frame(0.1, true));
    message('input.frame', frame(0.8, false));
    runtime.clock.advance(20);
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['position', { x: 0.1, y: 0.2 }, 0],
      ['primary', true, 0],
      ['position', { x: 0.8, y: 0.2 }, 0],
      ['primary', false, 0],
    ]);
  } finally {
    runtime.dispose();
    canvas.remove();
  }
});

it('keeps a short keyboard tap when a host pointer frame arrives in the same step', async () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const { runtime, events } = await start(0, canvas);
  try {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
    message('input.frame', frame(0.1, false));
    runtime.clock.advance(20);
    runtime.clock.advance(20);
    expect(events).toEqual([
      ['position', { x: 0.1, y: 0.2 }, 0],
      ['primary', true, 0],
      ['primary', false, 0],
    ]);
  } finally {
    runtime.dispose();
    canvas.remove();
  }
});
