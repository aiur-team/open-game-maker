import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';

import { Outbox, type OutboxEntry } from './outbox.js';

it('refuses new snapshots before an offline branch outbox grows without bound', async () => {
  const name = `save-offline-quota-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const scope = { userId: 'user', gameId: 'game', branchId: 'main' };
  const base: OutboxEntry = {
    ...scope,
    key: '',
    slotId: 'auto',
    headers: { 'if-match': '0' },
    body: new Uint8Array(8 * 1024 * 1024),
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 0,
  };
  for (let i = 0; i < 4; i += 1) await outbox.enqueue({ ...base, key: `old-${i}`, writerId: `tab-${i}`, createdAt: i });
  await expect(
    outbox.queue(
      { ...base, key: 'new', writerId: 'other', createdAt: 4 },
      scope,
      undefined,
      new Set(),
      new Set(),
      false,
    ),
  ).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect((await outbox.pending(scope)).map((entry) => entry.key)).toEqual(['old-0', 'old-1', 'old-2', 'old-3']);
  outbox.close();
  await Outbox.deleteDatabase(name);
});

it('shares the branch quota between queued snapshots and retained recovery copies', async () => {
  const name = `save-recovery-quota-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  try {
    const scope = { userId: 'user', gameId: 'game', branchId: 'main' };
    const base: OutboxEntry = {
      ...scope,
      key: 'queued',
      slotId: 'auto',
      headers: { 'if-match': '0' },
      body: new Uint8Array(16 * 1024 * 1024),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 0,
    };
    const copy = { ...base, key: 'local', kind: 'recovery' as const, label: '' };
    await outbox.enqueue(base);
    await outbox.storeRecoveryCopy(scope, copy);
    const body = new Uint8Array(1);
    await expect(outbox.storeRecoveryCopy(scope, { ...copy, key: 'another-copy', body })).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    await expect(
      outbox.queue({ ...base, key: 'another-write', body }, scope, undefined, new Set(), new Set(), false),
    ).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(await outbox.localCopies(scope)).toHaveLength(1);
    expect(await outbox.pending(scope)).toHaveLength(1);
  } finally {
    outbox.close();
    await Outbox.deleteDatabase(name);
  }
});
