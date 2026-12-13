import { expect, it, vi } from 'vitest';
import { createModelPreviewCache } from './model-preview-cache';

const preview = { image: 'data:image/png;base64,YQ==', anchorX: 1, anchorY: 1, scale: 1 };

it('keeps more than 64 active models without reloading evicted previews', async () => {
  const notify = vi.fn();
  const load = vi.fn(async () => preview);
  const cache = createModelPreviewCache(notify, vi.fn());
  for (let index = 0; index < 70; index++) cache.get(`model-${index}`, load);
  await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(70));
  for (let index = 0; index < 70; index++) expect(cache.get(`model-${index}`, load)).toEqual(preview);
  expect(load).toHaveBeenCalledTimes(70);
  cache.dispose();
});

it('notifies a new canvas when a shared pending model finishes', async () => {
  let resolve!: (value: typeof preview) => void;
  const loading = new Promise<typeof preview>((done) => {
    resolve = done;
  });
  const firstNotify = vi.fn();
  const secondNotify = vi.fn();
  const first = createModelPreviewCache(firstNotify, vi.fn());
  const second = createModelPreviewCache(secondNotify, vi.fn());
  first.get('wall', () => loading);
  second.get('wall', () => loading);
  first.dispose();
  resolve(preview);
  await vi.waitFor(() => expect(secondNotify).toHaveBeenCalledOnce());
  expect(firstNotify).not.toHaveBeenCalled();
  expect(second.get('wall')).toEqual(preview);
  second.dispose();
});

it('retries an unavailable model after a delay and displays it once it recovers', async () => {
  vi.useFakeTimers();
  try {
    const load = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(preview);
    const cache = createModelPreviewCache(() => cache.get('wall', load), vi.fn());
    cache.get('wall', load);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(cache.get('wall', load)).toEqual(preview);
    cache.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it('cancels a pending retry when the canvas closes', async () => {
  vi.useFakeTimers();
  try {
    const notify = vi.fn();
    const cache = createModelPreviewCache(notify, vi.fn());
    cache.get('wall', vi.fn().mockRejectedValue(new Error('unavailable')));
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    cache.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(notify).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('releases removed previews and cancels their pending work', async () => {
  let resolve!: (value: typeof preview) => void;
  let pendingSignal: AbortSignal | undefined;
  const release = vi.fn();
  const cache = createModelPreviewCache(vi.fn(), release);
  cache.get('visible', async () => preview);
  cache.get('removed', (_active, signal) => {
    pendingSignal = signal;
    return new Promise((done) => {
      resolve = done;
    });
  });
  await vi.waitFor(() => expect(cache.get('visible')).toEqual(preview));
  cache.retain(new Set());
  expect(release).toHaveBeenCalledWith(preview);
  expect(pendingSignal?.aborted).toBe(true);
  resolve(preview);
  await Promise.resolve();
  expect(cache.get('removed')).toBeUndefined();
  cache.dispose();
});
