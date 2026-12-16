import { afterEach, expect, it, vi } from 'vitest';

import { createPauseSource, createResumeGate, pausableTimeout } from './pausable-timeout.js';

afterEach(() => vi.useRealTimers());

it('counts only unpaused time and ignores wall-clock changes', async () => {
  vi.useFakeTimers();
  const pause = createPauseSource();
  const expired = vi.fn();
  const cancel = pausableTimeout(expired, 100, pause);
  await vi.advanceTimersByTimeAsync(40);
  vi.setSystemTime(Date.now() + 1_000_000);
  pause.set(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(expired).not.toHaveBeenCalled();
  pause.set(false);
  await vi.advanceTimersByTimeAsync(59);
  expect(expired).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(expired).toHaveBeenCalledOnce();
  cancel();
});

it('does not invoke a deferred entry after disposal', () => {
  const pause = createPauseSource();
  const resume = createResumeGate(pause);
  const start = vi.fn();
  pause.set(true);
  expect(resume.defer(start)).toBe(true);
  resume.dispose();
  pause.set(false);
  expect(start).not.toHaveBeenCalled();
});
