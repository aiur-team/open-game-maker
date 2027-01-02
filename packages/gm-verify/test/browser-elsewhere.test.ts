import { webkit, type Browser } from 'playwright';
import { afterEach, expect, it, vi } from 'vitest';

import { connectWebkit } from '../src/browser-elsewhere';

afterEach(() => vi.restoreAllMocks());

const ADDRESS = `ws://127.0.0.1:1/${'a'.repeat(32)}`;

it('uses the other browser, which gets the app through this computer', async () => {
  const connect = vi.spyOn(webkit, 'connect').mockResolvedValue('remote' as unknown as Browser);
  expect(await connectWebkit(ADDRESS, ['preview.example.test'])).toBe('remote');
  expect(connect).toHaveBeenCalledWith(
    ADDRESS,
    expect.objectContaining({ exposeNetwork: '<loopback>,preview.example.test' }),
  );
});

it('waits for a computer that is busy, and uses it once it answers', async () => {
  vi.useFakeTimers();
  const connect = vi.spyOn(webkit, 'connect').mockRejectedValueOnce(new Error('socket hang up'));
  connect.mockResolvedValue('remote' as unknown as Browser);
  const opened = connectWebkit(ADDRESS, []);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await opened).toBe('remote');
  vi.useRealTimers();
});

it('gives up on one that is off, at once on one that refuses, and never names the address', async () => {
  await expect(connectWebkit(ADDRESS, [], 0)).rejects.toThrow(/^the browser on the other computer did not answer$/u);
  const connect = vi.spyOn(webkit, 'connect').mockRejectedValue(new Error(`400 Bad Request ${ADDRESS}`));
  await expect(connectWebkit(ADDRESS, [])).rejects.toThrow(/^the browser on the other computer refused$/u);
  expect(connect).toHaveBeenCalledOnce();
});
