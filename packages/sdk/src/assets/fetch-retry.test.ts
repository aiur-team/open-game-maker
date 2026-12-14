import { expect, it, vi } from 'vitest';
import { fetchAsset } from './fetch-retry.js';

it('retries temporary failures and returns the recovered asset', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('asset'));
  const result = await fetchAsset(fetcher, 'https://example.test/asset');
  expect(await result.text()).toBe('asset');
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('limits retries and never retries a missing asset', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 503 }));
  expect((await fetchAsset(fetcher, 'https://example.test/asset')).status).toBe(503);
  expect(fetcher).toHaveBeenCalledTimes(3);
  fetcher.mockClear().mockResolvedValue(new Response(null, { status: 404 }));
  expect((await fetchAsset(fetcher, 'https://example.test/asset')).status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
