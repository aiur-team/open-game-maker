import { describe, expect, it, vi } from 'vitest';

import { createMiniLifecycle, SUSPEND_DEADLINE_MS } from '../../js/host/lifecycle.js';

function setup() {
  let at = 0;
  const send = vi.fn<(type: 'lifecycle.pause' | 'lifecycle.resume' | 'lifecycle.suspend') => string>(() => 'flush-1');
  const freeze = vi.fn();
  const setTargetFps = vi.fn();
  const render = vi.fn();
  const exit = vi.fn();
  const log = vi.fn();
  const saveError = vi.fn();
  const lifecycle = createMiniLifecycle({ now: () => at, send, freeze, setTargetFps, render, exit, log, saveError });
  return {
    lifecycle,
    send,
    freeze,
    setTargetFps,
    render,
    exit,
    log,
    saveError,
    time: (value: number) => {
      at = value;
    },
  };
}

describe('Mini suspend', () => {
  it('does not write an unrelated queued checkpoint or report a save when only an acknowledgement arrives', () => {
    const { lifecycle, log } = setup();
    const unrelated = vi.fn();
    lifecycle.lid(0);
    lifecycle.capture(unrelated, false);
    lifecycle.acknowledge('flush-1');
    expect(unrelated).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('suspend: acknowledged without a new save');
  });

  it('commits the staged save only after the matching acknowledgement, and reopens paused', () => {
    const { lifecycle, time, send, setTargetFps, freeze, log } = setup();
    const save = vi.fn();
    lifecycle.lid(0);
    expect(send).toHaveBeenCalledWith('lifecycle.suspend');
    expect(freeze).toHaveBeenLastCalledWith(true);
    time(40);
    lifecycle.capture(save, true);
    lifecycle.acknowledge('old-flush');
    expect(save).not.toHaveBeenCalled();
    time(45);
    lifecycle.acknowledge('flush-1');
    expect(save).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('suspend: flushed in 45 ms');
    expect(setTargetFps).toHaveBeenLastCalledWith(2);
    lifecycle.lid(1);
    expect(lifecycle.mode()).toBe('paused');
    expect(setTargetFps).toHaveBeenLastCalledWith(60);
    expect(send).not.toHaveBeenCalledWith('lifecycle.resume');
    lifecycle.resume();
    expect(send).toHaveBeenLastCalledWith('lifecycle.resume');
  });

  it('discards a pending and late save when the deadline expires', () => {
    const { lifecycle, time, log } = setup();
    const save = vi.fn();
    lifecycle.lid(0);
    lifecycle.capture(save, true);
    time(SUSPEND_DEADLINE_MS);
    lifecycle.poll();
    lifecycle.acknowledge('flush-1');
    lifecycle.lid(1);
    lifecycle.capture(save, true);
    expect(save).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('suspend: game did not ack in 250 ms');
    lifecycle.resume();
    lifecycle.capture(save, false);
    expect(save).toHaveBeenCalledOnce();
  });

  it('exits a quit only after the checkpoint, and discards data after a crash', () => {
    const { lifecycle, exit, setTargetFps } = setup();
    const save = vi.fn();
    lifecycle.pause();
    lifecycle.flush('quit');
    lifecycle.capture(save, true);
    expect(exit).not.toHaveBeenCalled();
    lifecycle.acknowledge('flush-1');
    expect(save).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
    lifecycle.reset();
    lifecycle.flush('power');
    lifecycle.capture(save, true);
    lifecycle.crash();
    lifecycle.acknowledge('flush-1');
    expect(save).toHaveBeenCalledOnce();
    expect(lifecycle.mode()).toBe('crashed');
    expect(setTargetFps).toHaveBeenLastCalledWith(60);
  });
});
