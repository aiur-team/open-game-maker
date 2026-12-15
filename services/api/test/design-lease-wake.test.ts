import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { LeaseMismatch, acquireLease, heartbeatLease, releaseLease } from '../src/design/lease.js';
import { ensureMainBranch } from '../src/design/store.js';
import { makeDeps } from './helpers.js';

const holder = {
  gameId: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  userId: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  sessionId: 'session-a',
};
const now = new Date('2026-11-01T16:00:00.000Z');

describe('edit lease after a sleeping tab', () => {
  it('revives a lapsed lease nobody took, and never a released one', () => {
    const deps = makeDeps();
    deps.db
      .insert(schema.games)
      .values({
        id: holder.gameId,
        ownerId: holder.userId,
        title: 'Game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now.toISOString(),
      })
      .run();
    const branch = ensureMainBranch(deps.sqlite, holder.gameId, { now, id: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV' });
    const lease = { ...holder, branchId: branch.id };
    const { token } = acquireLease(deps.sqlite, lease, { now });
    const asleep = new Date(now.getTime() + 600_000);

    expect(heartbeatLease(deps.sqlite, { ...lease, token }, { now: asleep }).token).toBe(token);
    releaseLease(deps.sqlite, { ...lease, token });
    expect(() => heartbeatLease(deps.sqlite, { ...lease, token }, { now: asleep })).toThrow(LeaseMismatch);
  });
});
