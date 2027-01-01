import { afterEach, expect, it, vi } from 'vitest';

import type { LeaseResult } from './api';
import { LeaseController } from './lease';

afterEach(() => {
  vi.useRealTimers();
});

const ok = (): LeaseResult => ({ ok: true, lease: { token: 4, expiresAt: '2026-11-02T03:00:00.000Z' } });

it('waits its turn while somebody else edits, and starts once they have left', async () => {
  vi.useFakeTimers();
  const held = { ok: false as const, kind: 'lease-lost' as const, holder: 'other-user' };
  const api = {
    acquire: vi.fn<() => Promise<LeaseResult>>(async () => held),
    heartbeat: vi.fn(async () => ok()),
    release: vi.fn(async () => ok()),
  };
  const onLost = vi.fn();
  const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost });

  const started = controller.start();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(api.acquire).toHaveBeenCalledTimes(3);
  expect(onLost).toHaveBeenCalledWith('other-user');
  expect(controller.token).toBeUndefined();

  api.acquire.mockResolvedValue(ok());
  await vi.advanceTimersByTimeAsync(15_000);
  await expect(started).resolves.toEqual(ok());
  expect(controller.token).toBe(4);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(api.heartbeat).toHaveBeenCalledOnce();
  await controller.stop();
});

it('asks no more for its turn once the editor is closed', async () => {
  vi.useFakeTimers();
  const api = {
    acquire: vi.fn(async () => ({ ok: false as const, kind: 'lease-lost' as const, holder: 'other-user' })),
    heartbeat: vi.fn(async () => ok()),
    release: vi.fn(async () => ok()),
  };
  const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn() });

  void controller.start();
  await vi.advanceTimersByTimeAsync(0);
  await controller.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(api.acquire).toHaveBeenCalledOnce();
});
