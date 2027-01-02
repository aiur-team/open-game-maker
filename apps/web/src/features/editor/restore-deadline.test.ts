import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { restoreDeadline } from './restore-deadline';

let now = 0;
beforeEach(() => {
  now = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The page freezes past the limit: the timer fires late, with the game's answer queued behind it. */
function freezePastLimit() {
  now += 15_000;
  vi.advanceTimersByTime(10_000);
}

describe('restore deadline (issue 5230)', () => {
  it('does not count time the page was frozen, so a waiting answer is read', async () => {
    const deadline = restoreDeadline();
    deadline.sent({});
    freezePastLimit();
    expect(deadline.expired()).toBe(false);
    deadline.stop();
    await expect(deadline.passed).resolves.toBeUndefined();
    deadline.clear();
  });

  it('still ends a game that stays silent', async () => {
    const deadline = restoreDeadline();
    const passed = deadline.passed.catch((error: unknown) => error);
    deadline.sent({});
    freezePastLimit();
    now += 15_000;
    vi.advanceTimersByTime(15_000);
    expect(deadline.expired()).toBe(true);
    expect(await passed).toEqual(new Error('save restore timed out'));
  });
});
