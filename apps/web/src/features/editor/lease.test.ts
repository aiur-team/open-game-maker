import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Lease, LeaseResult } from './api';
import { LeaseController } from './lease';

afterEach(() => {
  vi.useRealTimers();
});

function ok(): LeaseResult {
  return { ok: true, lease: { token: 4, expiresAt: '2026-11-02T03:00:00.000Z' } };
}

describe('lease controller', () => {
  it('retries a transient initial acquire failure and starts the lease', async () => {
    vi.useFakeTimers();
    const api = {
      acquire: vi
        .fn()
        .mockResolvedValueOnce({ ok: false as const, kind: 'retryable' as const, message: 'offline' })
        .mockResolvedValueOnce(ok()),
      heartbeat: vi.fn(async () => ok()),
      release: vi.fn(async () => ok()),
    };
    const onError = vi.fn();
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn(), onError });

    const started = controller.start();
    await vi.advanceTimersByTimeAsync(250);
    await started;
    await controller.stop();

    expect(api.acquire).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith('offline');
    expect(api.release).toHaveBeenCalledOnce();
  });

  it('does not retry an initial acquire after cleanup during backoff', async () => {
    vi.useFakeTimers();
    const api = {
      acquire: vi.fn(async () => ({ ok: false as const, kind: 'retryable' as const, message: 'offline' })),
      heartbeat: vi.fn(async () => ok()),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn() });

    const started = controller.start();
    await vi.advanceTimersByTimeAsync(0);
    await controller.stop();
    await vi.advanceTimersByTimeAsync(250);
    await started;

    expect(api.acquire).toHaveBeenCalledOnce();
    expect(api.heartbeat).not.toHaveBeenCalled();
  });

  it('stops retrying after the configured initial acquire limit', async () => {
    vi.useFakeTimers();
    const failure = { ok: false as const, kind: 'retryable' as const, message: 'offline' };
    const api = {
      acquire: vi.fn(async () => failure),
      heartbeat: vi.fn(async () => ok()),
      release: vi.fn(async () => ok()),
    };
    const onError = vi.fn();
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn(), onError });

    const started = controller.start();
    await vi.advanceTimersByTimeAsync(750);
    await expect(started).resolves.toEqual(failure);

    expect(api.acquire).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(3);
    expect(api.heartbeat).not.toHaveBeenCalled();
  });

  it('heartbeats every 15 seconds and releases exactly once', async () => {
    vi.useFakeTimers();
    const api = {
      acquire: vi.fn(async () => ok()),
      heartbeat: vi.fn(async () => ok()),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn() });

    await controller.start();
    await vi.advanceTimersByTimeAsync(30_000);
    await controller.stop();
    await controller.stop();

    expect(api.heartbeat).toHaveBeenCalledTimes(2);
    expect(api.release).toHaveBeenCalledOnce();
  });

  it('stops heartbeats and reports lease loss after a 423', async () => {
    vi.useFakeTimers();
    const onLost = vi.fn();
    const api = {
      acquire: vi.fn(async () => ok()),
      heartbeat: vi.fn(async () => ({ ok: false as const, kind: 'lease-lost' as const, holder: 'other-session' })),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost });

    await controller.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(api.heartbeat).toHaveBeenCalledOnce();
    expect(onLost).toHaveBeenCalledWith('other-session');
  });

  it('reports a transient heartbeat failure and its recovery', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const onRecovered = vi.fn();
    const api = {
      acquire: vi.fn(async () => ok()),
      heartbeat: vi
        .fn()
        .mockResolvedValueOnce({ ok: false as const, kind: 'retryable' as const, message: 'offline' })
        .mockResolvedValueOnce(ok()),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn(), onError, onRecovered });

    await controller.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(onError).toHaveBeenCalledWith('offline');
    expect(onRecovered).toHaveBeenCalledOnce();
  });

  it('gives up a heartbeat that hangs, so that the next one goes out', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const api = {
      acquire: vi.fn(async () => ok()),
      heartbeat: vi.fn<(token: number, signal: AbortSignal) => Promise<LeaseResult>>(() => new Promise(() => {})),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn(), onError });

    await controller.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(api.heartbeat).toHaveBeenCalledTimes(2);
    expect(api.heartbeat.mock.calls[0]![1].aborted).toBe(true);
    expect(onError).toHaveBeenCalledWith('Request timed out');
  });

  it('keeps its lease when something else answers a heartbeat', async () => {
    vi.useFakeTimers();
    const api = {
      acquire: vi.fn(async () => ok()),
      heartbeat: vi.fn<(token: number) => Promise<LeaseResult>>(async () => ({
        ok: true,
        lease: 'Sign in' as unknown as Lease,
      })),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn() });

    await controller.start();
    await expect(controller.renew()).resolves.toMatchObject({ ok: false, kind: 'retryable' });
    await vi.advanceTimersByTimeAsync(15_000);

    expect(api.heartbeat.mock.calls.map(([token]) => token)).toEqual([4, 4]);
  });

  it('releases a lease that resolves after StrictMode cleanup without starting a timer', async () => {
    vi.useFakeTimers();
    let resolveAcquire!: (result: LeaseResult) => void;
    const api = {
      acquire: vi.fn(() => new Promise<LeaseResult>((resolve) => (resolveAcquire = resolve))),
      heartbeat: vi.fn(async () => ok()),
      release: vi.fn(async () => ok()),
    };
    const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn() });

    const started = controller.start();
    await controller.stop();
    resolveAcquire(ok());
    await started;
    await vi.advanceTimersByTimeAsync(30_000);

    expect(api.release).toHaveBeenCalledWith(4);
    expect(api.heartbeat).not.toHaveBeenCalled();
  });
});
