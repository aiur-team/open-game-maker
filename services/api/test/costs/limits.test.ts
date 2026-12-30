import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { controlRows, eventsOf, resumeTarget, setLimit } from '../../src/costs/controls.js';
import { checkLimits } from '../../src/costs/limits.js';
import { isStopped } from '../../src/costs/stops.js';
import { saveResult, takeTurn } from '../../src/costs/store.js';
import { seededApp, X } from '../admin-fixture.js';

// All amounts are invented.
const NOW = new Date('2026-12-11T00:00:00.000Z');
const NEW_YEAR = '2027-01-01T00:00:00.000Z';
const LATER = new Date('2027-01-02T00:00:00.000Z');
const admin = { userId: X.admin.userId };
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

async function setup() {
  const { deps } = await seededApp();
  const send = vi.fn<(message: { to: string; subject: string; text: string }) => Promise<void>>(async () => undefined);
  deps.registry.mailSender = { send } as unknown as typeof deps.registry.mailSender;
  const spend = (spentUsd: number, now = NOW) => {
    takeTurn(deps.db, 'railway', now);
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    saveResult(deps.db, 'railway', { basis: 'reported', spentUsd, periodStart, periodEnd }, now);
  };
  const limit = (limitUsd: number, autoStop = false, id: 'railway' | 'total' = 'railway') =>
    setLimit(deps.db, id, { limitUsd, autoStop }, admin, NOW);
  const admins = deps.db.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.role, 'admin')).all().length;
  return { deps, send, spend, limit, admins, check: (now = NOW) => checkLimits(deps, now) };
}

describe('the alert at 80 %', () => {
  it('mails each admin once per period, and says when the limit is reached', async () => {
    const { send, spend, limit, admins, check } = await setup();
    limit(10);
    spend(7.99);
    await check();
    expect(send).not.toHaveBeenCalled();
    spend(8);
    await check();
    await check();
    expect(send).toHaveBeenCalledTimes(admins);
    expect(send.mock.calls[0]![0]).toMatchObject({ subject: 'Railway: over 80% of the limit used' });
    expect(send.mock.calls[0]![0].text).toContain('$8.00 of the $10.00 limit');
    spend(12, LATER);
    await check(LATER);
    expect(send).toHaveBeenCalledTimes(2 * admins);
    expect(send.mock.lastCall![0].subject).toBe('Railway: limit reached');
  });

  it('tries again when no mail went out', async () => {
    const { deps, send, spend, limit, admins, check } = await setup();
    limit(10);
    spend(9);
    send.mockRejectedValue(new Error('down'));
    await check();
    expect(controlRows(deps.db).get('railway')!.alertedUntil).toBeNull();
    send.mockReset();
    await check();
    expect(send).toHaveBeenCalledTimes(admins);
  });

  it('does nothing about a limit nobody saved, or about a provider without a reading', async () => {
    const { deps, send, spend, limit, check } = await setup();
    spend(10_000);
    limit(1, true, 'total');
    deps.db.delete(schema.costReadings).run();
    await check();
    spend(10_000);
    deps.db.delete(schema.costControls).run();
    await check();
    expect(send).not.toHaveBeenCalled();
    expect(isStopped(deps.db, 'railway')).toBe(false);
  });
});

describe('the automatic stop', () => {
  it('stops at the limit only where an admin turned it on', async () => {
    const { deps, spend, limit, check } = await setup();
    limit(10);
    spend(10);
    await check();
    expect(isStopped(deps.db, 'railway')).toBe(false);
    limit(10, true);
    await check();
    await check();
    expect(isStopped(deps.db, 'railway')).toBe(true);
    expect(eventsOf(deps.db, 'railway').filter(({ kind }) => kind === 'stopped')).toMatchObject([
      { by: 'limit', at: NOW.toISOString() },
    ]);
    expect(isStopped(deps.db, 'images')).toBe(false);
  });

  it('stops everything at the total limit', async () => {
    const { deps, spend, limit, check } = await setup();
    limit(10, true, 'total');
    spend(10);
    await check();
    expect(isStopped(deps.db, 'images')).toBe(true);
  });

  it('leaves a provider on for the rest of the period, and guards the next one again', async () => {
    const { deps, spend, limit, check } = await setup();
    limit(10, true);
    spend(11);
    await check();
    resumeTarget(deps.db, 'railway', { resetsAt: NEW_YEAR }, admin, NOW);
    await check();
    expect(isStopped(deps.db, 'railway')).toBe(false);
    spend(11, LATER);
    await check(LATER);
    expect(isStopped(deps.db, 'railway')).toBe(true);
  });

  it('stops again at a new limit that is reached too', async () => {
    const { deps, spend, limit, check } = await setup();
    limit(10, true);
    spend(11);
    await check();
    resumeTarget(deps.db, 'railway', { limitUsd: 20, resetsAt: NEW_YEAR }, admin, NOW);
    await check();
    expect(isStopped(deps.db, 'railway')).toBe(false);
    spend(20);
    await check();
    expect(isStopped(deps.db, 'railway')).toBe(true);
  });
});
