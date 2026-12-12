import { afterEach, expect, it, vi } from 'vitest';

import { captureSavedLook } from './saved-look';

afterEach(() => vi.useRealTimers());

it('waits for a newer sampled frame when the game cannot capture a fresh still', async () => {
  vi.useFakeTimers();
  const capture = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ image: 'old', capturedAt: 100 })
    .mockResolvedValueOnce({ image: 'old', capturedAt: 100 })
    .mockResolvedValueOnce({ image: 'saved', capturedAt: 5_100 });
  const result = captureSavedLook(capture, () => true);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(result).resolves.toBe('saved');
  expect(capture.mock.calls.map(([fresh]) => fresh)).toEqual([true, false, false, false]);
});

it('does not reuse an unversioned or replaced frame', async () => {
  const capture = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ image: 'unknown' });
  await expect(captureSavedLook(capture, () => true)).resolves.toBeUndefined();
  const late = vi.fn().mockResolvedValue({ image: 'old', capturedAt: 100 });
  await expect(captureSavedLook(late, () => false)).resolves.toBeUndefined();
});

it('does not fall back after a supported fresh request is canceled', async () => {
  vi.useFakeTimers();
  const capture = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ image: 'old', capturedAt: 100 })
    .mockResolvedValueOnce({ image: 'other-scene', capturedAt: 5_100 });
  const result = captureSavedLook(capture, () => true, true);
  await vi.advanceTimersByTimeAsync(500);
  await expect(result).resolves.toBeUndefined();
  expect(capture).toHaveBeenCalledTimes(1);
});

it('stops waiting when the running scene changes between samples', async () => {
  vi.useFakeTimers();
  let active = true;
  const capture = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ image: 'old', capturedAt: 100 });
  const result = captureSavedLook(capture, () => active);
  await vi.advanceTimersByTimeAsync(0);
  active = false;
  await vi.advanceTimersByTimeAsync(500);
  await expect(result).resolves.toBeUndefined();
  expect(capture).toHaveBeenCalledTimes(2);
});

it('waits through an empty ring for two timestamped samples', async () => {
  vi.useFakeTimers();
  const capture = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ image: 'first', capturedAt: 100 })
    .mockResolvedValueOnce({ image: 'saved', capturedAt: 5_100 });
  const result = captureSavedLook(capture, () => true);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(result).resolves.toBe('saved');
});

it('waits for the next ring sample when the first frame arrives late', async () => {
  vi.useFakeTimers();
  let sample: { image: string; capturedAt: number } | undefined;
  const capture = vi.fn(async (fresh: boolean) => (fresh ? undefined : sample));
  const result = captureSavedLook(capture, () => true);
  await vi.advanceTimersByTimeAsync(4_000);
  sample = { image: 'old', capturedAt: 100 };
  await vi.advanceTimersByTimeAsync(5_000);
  sample = { image: 'saved', capturedAt: 5_100 };
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(result).resolves.toBe('saved');
});
