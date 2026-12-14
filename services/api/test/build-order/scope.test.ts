import { describe, expect, it } from 'vitest';
import { requireGameBuildOrder, settleDiscoveryBatch, withDiscoveryLease } from '../../src/build-order/scope.js';

describe('build order game scope', () => {
  const owns = (id: string) => id === '10';
  it('accepts only a complete feature from the game repository', () => {
    expect(() =>
      requireGameBuildOrder(
        { repository: 'owner/repo', tickets: [{ number: 10, feature: 'forest' }] },
        'forest',
        owns,
        'owner/repo',
      ),
    ).not.toThrow();
    for (const document of [
      {
        tickets: [
          { number: 10, feature: 'forest' },
          { number: 11, feature: 'forest' },
        ],
      },
      { tickets: [] },
      { tickets: [{ number: '10', feature: 'forest' }] },
      { tickets: [{ number: 10, feature: 'other' }] },
      {},
    ])
      expect(() =>
        requireGameBuildOrder({ repository: 'owner/repo', ...document }, 'forest', owns, 'owner/repo'),
      ).toThrow();
    expect(() =>
      requireGameBuildOrder(
        { repository: 'other/repo', tickets: [{ number: 10, feature: 'forest' }] },
        'forest',
        owns,
        'owner/repo',
      ),
    ).toThrow();
    expect(() =>
      requireGameBuildOrder({ tickets: [{ number: 10, feature: 'forest' }] }, 'forest', owns, 'owner/repo'),
    ).toThrow();
  });
});

it('allows one discovery per principal and releases the lease after failure', async () => {
  let finish!: () => void;
  const pending = withDiscoveryLease(
    'creator',
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await expect(withDiscoveryLease('creator', async () => undefined)).rejects.toMatchObject({ status: 429 });
  finish();
  await pending;
  await expect(
    withDiscoveryLease('creator', async () => {
      throw new Error('unavailable');
    }),
  ).rejects.toThrow('unavailable');
  await expect(withDiscoveryLease('creator', async () => 'ok')).resolves.toBe('ok');
});

it('keeps the discovery lease until all failed batch siblings settle', async () => {
  let finish!: () => void;
  const sibling = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const pending = withDiscoveryLease('creator', () =>
    settleDiscoveryBatch([Promise.reject(new Error('failed')), sibling]),
  );
  const rejection = expect(pending).rejects.toMatchObject({ status: 503 });
  await expect(withDiscoveryLease('creator', async () => undefined)).rejects.toMatchObject({ status: 429 });
  finish();
  await rejection;
  await expect(withDiscoveryLease('creator', async () => 'ok')).resolves.toBe('ok');
});
