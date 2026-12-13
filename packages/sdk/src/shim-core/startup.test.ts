import { afterEach, describe, expect, it, vi } from 'vitest';

import { beginWasmStartup } from './startup.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('WASM startup reporting', () => {
  it('keeps reporting boot progress until the first frame, including startup beyond 30 seconds', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const startup = beginWasmStartup({ send });
    vi.advanceTimersByTime(35_000);
    expect(send.mock.calls).toEqual(
      Array.from({ length: 4 }, () => ['load.progress', { phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 }]),
    );
    startup.finish();
    vi.advanceTimersByTime(30_000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets the host detect an engine that never finishes starting', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    beginWasmStartup({ send });
    vi.advanceTimersByTime(120_000);
    const numberOfReports = send.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(send).toHaveBeenCalledTimes(numberOfReports);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    new RangeError('WebAssembly.Memory(): could not allocate memory'),
    new RangeError('Array buffer allocation failed'),
    new Error('Out of memory'),
    new WebAssembly.RuntimeError('Aborted(OOM)'),
  ])('reports a memory refusal once and stops sending progress (%s)', (error) => {
    vi.useFakeTimers();
    const send = vi.fn();
    const startup = beginWasmStartup({ send });
    startup.fail(error);
    startup.fail(error);
    vi.advanceTimersByTime(30_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('error', {
      code: 'runtime-out-of-memory',
      message: 'The browser could not allocate enough memory to start the game.',
    });
  });

  it('leaves ordinary startup errors to the host’s normal stall handling', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const startup = beginWasmStartup({ send });
    startup.fail(new RangeError('Invalid array length'));
    vi.advanceTimersByTime(30_000);
    expect(send).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
