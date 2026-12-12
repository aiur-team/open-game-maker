import { expect, it, vi } from 'vitest';

import { SdkHostApi } from './host-api.js';

it('delivers out-of-order host replies only to their corresponding score request', async () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  host.setCapabilities(['host.scores']);
  try {
    const submitted = host.scores.submit('high', { value: 70 });
    const best = host.scores.best('high', 'household');
    expect(send).toHaveBeenNthCalledWith(1, 'score.submit', { board: 'high', value: 70, requestId: 's1' });
    expect(send).toHaveBeenNthCalledWith(2, 'score.query', {
      board: 'high',
      kind: 'best',
      scope: 'household',
      requestId: 's2',
    });
    const row = { player: 'Mia', value: 70 };
    host.resolveScoreResult({ requestId: 's2', ok: true, rows: [row] });
    host.resolveScoreResult({
      requestId: 's1',
      ok: true,
      submit: { id: 'score-one', status: 'accepted', personalBest: true },
    });
    await expect(best).resolves.toEqual(row);
    await expect(submitted).resolves.toEqual({ id: 'score-one', status: 'accepted', personalBest: true });
  } finally {
    host.dispose();
  }
});

it('settles requests on timeout and disposal, and leaves no score requests on a disposed frame', async () => {
  vi.useFakeTimers();
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  host.setCapabilities(['host.scores']);
  try {
    const submitted = host.scores.submit('high', { value: 42 });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(submitted).resolves.toMatchObject({ status: 'pending', personalBest: false });
    const best = host.scores.best('high');
    const top = host.scores.top('high');
    host.dispose();
    await expect(best).resolves.toBeNull();
    await expect(top).resolves.toEqual([]);
    await expect(host.scores.best('high')).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    host.dispose();
    vi.useRealTimers();
  }
});
