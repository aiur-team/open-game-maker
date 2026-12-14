import { afterEach, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({
  api: request,
  apiFetch: vi.fn(),
  sse: vi.fn(),
  ApiError: class extends Error {},
}));

import { requestSceneGrant } from './api';

afterEach(() => {
  vi.useRealTimers();
  request.mockReset();
});

it('stops waiting and cancels a stalled optional scene access request', async () => {
  vi.useFakeTimers();
  request.mockImplementation(() => new Promise(() => {}));
  const result = requestSceneGrant('game', 'build');
  const rejected = expect(result).rejects.toThrow('scene access timed out');
  await vi.advanceTimersByTimeAsync(3_000);
  await rejected;
  expect(request.mock.calls[0]![1].signal.aborted).toBe(true);
});
