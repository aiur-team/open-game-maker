import { afterEach, expect, it, vi } from 'vitest';

import { withCheckoutSlot } from '../src/external-games/checkout-limit.js';
import { checkUpstream } from '../src/external-games/update.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('bounds concurrent checkout inspections and releases slots after failure', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = Array.from({ length: 4 }, () =>
    withCheckoutSlot(async () => {
      await gate;
    }),
  );
  await expect(withCheckoutSlot(async () => {})).rejects.toMatchObject({ status: 503 });
  release();
  await Promise.all(running);
  await expect(
    withCheckoutSlot(async () => {
      throw new Error('failed');
    }),
  ).rejects.toThrow('failed');
  await expect(withCheckoutSlot(async () => 'ok')).resolves.toBe('ok');
});

it('keeps a repeat source from consuming another source’s check budget', async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  let head = 'a';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const sourceId = url.includes('/second/') ? 502 : 501;
      if (url.endsWith('/commits?per_page=1')) return Response.json([{ sha: head.repeat(40) }]);
      return Response.json({ id: sourceId });
    }),
  );
  for (const pin of ['b', 'c', 'd']) {
    await expect(checkUpstream('first/repo', pin.repeat(40), 501, pin.repeat(40))).rejects.toThrow();
  }
  await expect(checkUpstream('first/repo', 'e'.repeat(40), 501, 'e'.repeat(40))).rejects.toThrow('rate limited');
  const result = await checkUpstream('second/repo', 'a'.repeat(40), 502, 'a'.repeat(40));
  expect(result).toEqual({ status: 'upToDate' });
  clock.mockReturnValue(now + 300_001);
  head = 'b';
  expect(await checkUpstream('first/repo', 'b'.repeat(40), 501, 'b'.repeat(40))).toEqual({ status: 'upToDate' });
});
