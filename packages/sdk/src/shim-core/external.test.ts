import type { ActionFrame } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { ExternalGameContext } from '../external/boot.js';
import { createExternalShim } from './external.js';

function context() {
  const emit = vi.fn();
  const value = {
    host: { capabilities: new Set(), viewport: {}, settings: {}, events: { emit } },
    storage: {},
    firstFrame: vi.fn(),
    progress: vi.fn(),
    isPaused: () => false,
  } as unknown as ExternalGameContext;
  return { value, emit };
}

describe('external shim adapter', () => {
  it('preserves player-zero action snapshots and releases held input', async () => {
    const received: ActionFrame[] = [];
    const runtime = { setPaused: vi.fn(), dispose: vi.fn() };
    const adapter = createExternalShim({
      actions: ['left', 'jump', 'pause'],
      pauseAction: 'pause',
      start(_context, host) {
        host.onInput((frame) => received.push(frame));
        return { runtime };
      },
    });

    await adapter.start(context().value);
    adapter.input.bindings.left!(true, 0);
    adapter.input.bindings.jump!(true, 1);
    adapter.input.bindings.jump!(true, 0);
    adapter.input.release();
    expect(received).toEqual([
      { tick: 1, source: 'gamepad', playerIndex: 0, actions: { left: true } },
      { tick: 2, source: 'gamepad', playerIndex: 0, actions: { left: true, jump: true } },
      { tick: 3, source: 'gamepad', playerIndex: 0, actions: {}, cancelPending: true },
    ]);
  });

  it('forwards single-action changes for each player', async () => {
    const received: ActionFrame[] = [];
    const adapter = createExternalShim({
      actions: ['left'],
      inputMode: 'action',
      start(_context, host) {
        host.onInput((frame) => received.push(frame));
        return { runtime: { setPaused() {}, dispose() {} } };
      },
    });
    await adapter.start(context().value);
    adapter.input.bindings.left!(true, 1);
    adapter.input.bindings.left!(false, 0);
    adapter.input.release();
    expect(
      received.map(({ playerIndex, actions, cancelPending }) => ({ playerIndex, actions, cancelPending })),
    ).toEqual([
      { playerIndex: 1, actions: { left: true }, cancelPending: undefined },
      { playerIndex: 0, actions: { left: false }, cancelPending: undefined },
      { playerIndex: 0, actions: {}, cancelPending: true },
      { playerIndex: 1, actions: {}, cancelPending: true },
    ]);
  });

  it('does not include rejected actions in a later frame', async () => {
    const received: ActionFrame[] = [];
    const adapter = createExternalShim({
      actions: ['left', 'ignored'],
      accept: (action) => action !== 'ignored',
      start(_context, host) {
        host.onInput((frame) => received.push(frame));
        return { runtime: { setPaused() {}, dispose() {} } };
      },
    });
    await adapter.start(context().value);
    adapter.input.bindings.ignored!(true, 0);
    adapter.input.bindings.left!(true, 0);
    expect(received).toEqual([{ tick: 1, source: 'gamepad', playerIndex: 0, actions: { left: true } }]);
  });
});

describe('external shim lifecycle', () => {
  it('reports a shim failure through the hosted session without native diagnostics', async () => {
    const { value } = context();
    const fail = vi.fn();
    value.fail = fail;
    const adapter = createExternalShim({
      actions: [],
      start(_context, host) {
        host.reportError?.('runtime');
        return { runtime: { setPaused() {}, dispose() {} } };
      },
    });
    await adapter.start(value);
    await Promise.resolve();
    expect(fail).toHaveBeenCalledOnce();
    expect(fail.mock.calls[0]?.[0]).toMatchObject({ message: 'The game engine stopped unexpectedly.' });
    adapter.dispose();
  });

  it('starts frame ticks when an input listener actually receives a frame', async () => {
    const received: ActionFrame[] = [];
    const adapter = createExternalShim({
      actions: ['left'],
      start(_context, host) {
        host.onInput((frame) => received.push(frame));
        return { runtime: { setPaused() {}, dispose() {} } };
      },
    });
    adapter.input.bindings.left!(true, 0);
    await adapter.start(context().value);
    adapter.input.bindings.left!(false, 0);
    expect(received).toEqual([{ tick: 1, source: 'gamepad', playerIndex: 0, actions: { left: false } }]);
  });

  it('forwards lifecycle during startup and gates capture on a real checkpoint', async () => {
    let finish!: () => void;
    let checkpoint!: () => void;
    const loaded = new Promise<void>((resolve) => (finish = resolve));
    const runtime = { setPaused: vi.fn(), dispose: vi.fn() };
    const { value, emit } = context();
    const adapter = createExternalShim({
      actions: [],
      storage: { config: {} as never },
      waitForCheckpoint: true,
      start(_context, _host, markCheckpoint) {
        checkpoint = markCheckpoint;
        return { runtime, loaded };
      },
    });
    const started = adapter.start(value);
    expect(adapter.storage!.canCapture!()).toBe(false);
    adapter.pause();
    adapter.resume();
    expect(runtime.setPaused.mock.calls).toEqual([[true], [false]]);
    checkpoint();
    expect(adapter.storage!.canCapture!()).toBe(true);
    expect(emit).toHaveBeenCalledWith('checkpoint', {});
    finish();
    await started;
    adapter.dispose();
    adapter.dispose();
    checkpoint();
    expect(runtime.dispose).toHaveBeenCalledOnce();
    expect(emit).toHaveBeenCalledOnce();
    expect(adapter.storage!.canCapture!()).toBe(false);
  });
});
