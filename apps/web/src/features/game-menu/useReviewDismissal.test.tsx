import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useReviewDismissal } from './useReviewDismissal';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../lib/api/client', () => ({ api: request }));
vi.mock('../../app/query', () => ({ queryClient: { invalidateQueries: vi.fn() } }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('allows undo for five seconds before delivering a dismissal', async () => {
  vi.useFakeTimers();
  request.mockImplementation(async (_path, options) =>
    options.method === 'POST' ? { remainingMs: 5000 } : { status: 'restored' },
  );
  const review = {
    kind: 'round' as const,
    gameId: 'g1',
    round: { id: 'r1', ticket: '42', question: 'Ready?', media: [] },
  };
  const { result } = renderHook(() => useReviewDismissal());
  await act(async () => {
    result.current.dismiss('key', 'Ready?', undefined, review);
    await Promise.resolve();
  });
  expect(result.current.hidden.has('key')).toBe(true);
  act(() => vi.advanceTimersByTime(4999));
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => {
    result.current.undo();
    await Promise.resolve();
  });
  act(() => vi.advanceTimersByTime(1));
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.current.hidden.has('key')).toBe(false);
  await act(async () => {
    result.current.dismiss('key', 'Ready?', undefined, review);
    await Promise.resolve();
  });
  await act(async () => vi.advanceTimersByTimeAsync(4999));
  expect(result.current.toast).toBeDefined();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(result.current.toast).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledWith(
    '/games/g1/review-rounds/r1/dismiss',
    expect.objectContaining({ method: 'POST' }),
  );
});

it('dismisses a standalone preview by its ticket and build', async () => {
  vi.useFakeTimers();
  request.mockResolvedValue({ remainingMs: 5000 });
  const { result } = renderHook(() => useReviewDismissal());
  await act(async () => {
    result.current.dismiss('preview', 'Ready?', undefined, {
      kind: 'standalone-preview',
      gameId: 'g1',
      preview: { ticket: '42', buildId: 'build-1', createdAt: '2026-01-01' },
    });
    await Promise.resolve();
  });
  expect(request).toHaveBeenCalledWith(
    '/games/g1/previews/42/build-1/dismiss',
    expect.objectContaining({ method: 'POST' }),
  );
  await act(async () => {
    result.current.undo();
    await Promise.resolve();
  });
});
