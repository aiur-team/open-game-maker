import { afterEach, expect, it, vi } from 'vitest';

import { postTransaction, type Lease, type LeaseResult } from './api';
import { LeaseController } from './lease';

/** What a sign-in page or a proxy's page is to a request that expects the design API. */
const SOMETHING_ELSE = 'Sign in to this network';
const lease = { ok: true as const, lease: { token: 4, expiresAt: '2026-07-31T15:10:00Z' } };

async function startLease(answer: (token: number, signal: AbortSignal) => Promise<LeaseResult>) {
  vi.useFakeTimers();
  const heartbeat = vi.fn(answer);
  const onError = vi.fn();
  const api = { acquire: async () => lease, heartbeat, release: async () => lease };
  const controller = new LeaseController({ api, heartbeatMs: 15_000, onLost: vi.fn(), onError });
  await controller.start();
  return { controller, heartbeat, onError };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('counts no edit as saved when something else answers', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(SOMETHING_ELSE)));
  const edit = { kind: 'manual' as const, label: 'Light', commands: [], patches: [], inverse: [] };
  const body = { ...edit, baseRev: 4, leaseToken: 4, baseBuildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', sessionId: 'a' };
  await expect(postTransaction('g', 'main', body)).resolves.toMatchObject({ ok: false, kind: 'retryable' });
});

it('keeps the lease when something else answers a heartbeat', async () => {
  const { controller, heartbeat } = await startLease(async () => ({
    ok: true,
    lease: SOMETHING_ELSE as unknown as Lease,
  }));
  await expect(controller.renew()).resolves.toMatchObject({ ok: false, kind: 'retryable' });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(heartbeat.mock.calls.map(([token]) => token)).toEqual([4, 4]);
});

it('gives up a heartbeat that nobody answers, so that the next one goes out', async () => {
  const { heartbeat, onError } = await startLease(() => new Promise(() => undefined));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(heartbeat).toHaveBeenCalledTimes(2);
  expect(heartbeat.mock.calls[0]![1].aborted).toBe(true);
  expect(onError).toHaveBeenCalledWith('Request timed out');
});
