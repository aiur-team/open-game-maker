import type { ActionFrame, GameInstance } from '@ogm/contracts';
import { POINTER_CONTROLS_CAPABILITY } from '@ogm/contracts/input';
import { describe, expect, it, vi } from 'vitest';

import { STEP_MS } from '../core/clock.js';
import { EventRing } from '../core/events.js';
import type { SdkHostApi } from '../core/host-api.js';
import { RuntimeImpl } from '../core/runtime.js';
import { connectExternalPointer, type ExternalPointerEvent } from './pointer.js';

const controls = { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' };
const down: ActionFrame = {
  playerIndex: 0,
  source: 'touch',
  tick: 1,
  actions: { position: { x: 0.5, y: 0.5 }, primary: true },
};

function fixture() {
  const host = {
    capabilities: new Set([POINTER_CONTROLS_CAPABILITY]),
    settings: { onChange: () => () => undefined },
    dispatchInput: vi.fn(),
  } as unknown as SdkHostApi;
  const instance = { dispose: vi.fn() } as unknown as GameInstance<unknown, unknown>;
  const runtime = new RuntimeImpl(instance, host, 'draft', 'play', new EventRing(), () => undefined);
  const events: ExternalPointerEvent[] = [];
  const disconnect = connectExternalPointer(runtime, {
    controls,
    disableNativeReaders: () => undefined,
    receive: (event) => events.push(event),
  });
  return { runtime, events, disconnect };
}

describe('external pointer runtime integration', () => {
  it('cancels an already-consumed press when local input becomes held', () => {
    const { runtime, events, disconnect } = fixture();
    runtime.acceptHostFrame(down);
    runtime.advance(STEP_MS, false);
    expect(events.map(({ kind }) => kind)).toEqual(['down']);
    runtime.setLocalInputHeld(true, true);
    runtime.setLocalInputHeld(true, true);
    expect(events.map(({ kind }) => kind)).toEqual(['down', 'cancel']);
    disconnect();
    runtime.dispose();
  });

  it('cancels a held pointer even when the cancellation has no actions', () => {
    const { runtime, events, disconnect } = fixture();
    runtime.acceptHostFrame(down);
    runtime.advance(STEP_MS, false);
    runtime.acceptHostFrame({ playerIndex: 0, source: 'touch', tick: 2, cancelPending: true, actions: {} });
    runtime.advance(STEP_MS, false);
    expect(events.map(({ kind }) => kind)).toEqual(['down', 'cancel']);
    expect(events.at(-1)).toMatchObject({ releasedButtons: 1, buttons: 0 });
    disconnect();
    runtime.dispose();
  });

  it.each([false, true])('delivers host input before injected input with merger=%s', (withMerger) => {
    const { runtime, events, disconnect } = fixture();
    if (withMerger) runtime.attachInput({ mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: false } });
    const record = vi.fn();
    runtime.onHostInputConsumed(record);
    runtime.acceptHostFrame(down);
    runtime.inject({ ...down, actions: { ...down.actions, primary: false } });
    runtime.advance(STEP_MS, false);
    expect(events.map(({ kind }) => kind)).toEqual(['down', 'up']);
    expect(record).toHaveBeenCalledOnce();
    expect(record.mock.calls[0]![0]).toEqual([down]);
    disconnect();
    runtime.dispose();
  });

  it('suppresses held injected local input while preserving network and replay input', () => {
    const { runtime, events, disconnect } = fixture();
    runtime.attachInput({ mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: false } });
    runtime.setLocalInputHeld(true, true);
    const observed = vi.fn();
    runtime.onHostInputConsumed(observed, { includeInjected: true });
    const network: ActionFrame = { ...down, source: 'network' };
    runtime.inject(down);
    runtime.inject(network);
    runtime.inject({ ...network, playerIndex: 4 });
    runtime.advance(STEP_MS, false);
    expect(events).toEqual([]);
    expect(observed.mock.calls.flatMap(([frames]) => frames)).toEqual([network]);

    runtime.setInputReplay(true);
    runtime.inject(down);
    runtime.advance(STEP_MS, false);
    expect(events.map(({ kind }) => kind)).toEqual(['down']);
    expect(observed.mock.calls.flatMap(([frames]) => frames)).toEqual([network, down]);
    disconnect();
    runtime.dispose();
  });

  it('uses the input merger seat when a local hold covers only one player', () => {
    const { runtime, disconnect } = fixture();
    runtime.attachInput({
      localPlayerIndex: 1,
      mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: false },
    });
    runtime.setLocalInputHeld(true);
    const observed = vi.fn();
    runtime.onHostInputConsumed(observed, { includeInjected: true });
    runtime.inject({ ...down, playerIndex: 1 });
    runtime.inject(down);
    runtime.advance(STEP_MS, false);
    expect(observed.mock.calls.flatMap(([frames]) => frames)).toEqual([down]);
    disconnect();
    runtime.dispose();
  });

  it.each([false, true])('delivers injected pointer frames during replay=%s without recording them again', (replay) => {
    const { runtime, events, disconnect } = fixture();
    const record = vi.fn();
    runtime.onHostInputConsumed(record);
    runtime.setInputReplay(replay);
    runtime.inject(down);
    runtime.inject({ ...down, actions: { ...down.actions, primary: false } });
    runtime.advance(STEP_MS, false);
    expect(events.map(({ kind }) => kind)).toEqual(['down', 'up']);
    expect(record.mock.calls.flatMap(([frames]) => frames)).toEqual([]);
    disconnect();
    runtime.dispose();
  });
});
