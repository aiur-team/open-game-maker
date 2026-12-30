import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';

const touchControl = vi.hoisted(() => vi.fn());
vi.mock('../app-capture/playtest-controls', () => ({ touchControl }));
const { InputHand } = await import('../app-capture/input-hands');

/** A page whose button is shown, and where every wait only moves the clock. */
function hand() {
  const page = {
    locator: () => ({ first: () => ({ waitFor: async () => {} }) }),
    waitForTimeout: async (ms: number) => {
      vi.advanceTimersByTime(ms);
    },
  } as unknown as Page;
  return new InputHand(
    'touch',
    page,
    { tap: [], then: [], keys: [], pad: [] } as never,
    { send: async () => ({}) } as never,
  );
}

afterEach(() => {
  vi.useRealTimers();
  touchControl.mockReset();
});

describe('a step on an on-screen button of the declared start', () => {
  it('taps again while the game changes its control set, as a finger would', async () => {
    vi.useFakeTimers();
    touchControl.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue('a');
    await hand().step('host:a');
    expect(touchControl).toHaveBeenCalledTimes(3);
  });

  it('still fails a button that stays covered', async () => {
    vi.useFakeTimers();
    touchControl.mockResolvedValue(null);
    await expect(hand().step('host:a')).rejects.toThrow('its on-screen button is covered or off');
    /* Given up after a second and a half, not at the first look and not at the step's whole half minute. */
    expect(touchControl.mock.calls.length).toBeGreaterThan(10);
    expect(touchControl.mock.calls.length).toBeLessThan(20);
  });
});
