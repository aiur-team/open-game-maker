import { expect, it, vi } from 'vitest';

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: (...args: unknown[]) => {
    const callback = args.at(-1) as (error: Error) => void;
    callback(new Error('git_unavailable'));
  },
}));
vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  realpath: async (path: string) => path,
  stat: async () => ({ isDirectory: () => true }),
  lstat: async () => {
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  },
}));

import { reviewCheckout } from '../../src/review-rounds/tracks.js';

it('does not treat an unavailable registered checkout as a missing managed workspace', async () => {
  const error = await reviewCheckout('/registered', '42', 'owner/repo').catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe('git_unavailable');
  await expect(reviewCheckout('/managed', '42', 'owner/repo', { managedFleet: true })).rejects.toThrow(
    'review_checkout_missing',
  );
});
