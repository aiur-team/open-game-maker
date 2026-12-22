import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app/app.js';
import { reserve } from '../../src/budget/ledger.js';
import { createControlsRoutes } from '../../src/jobs/controls.js';
import { creatorHoldsSlot } from '../../src/jobs/creator-slot.js';
import { tick } from '../../src/jobs/scheduler.js';
import { asUser } from '../helpers.js';
import { at, setup } from './work-setup.js';

// #3666: a creator has one job slot, so a slot nobody gives back stops every later request from that account.
describe('creator slot after a job ends', () => {
  type Setup = ReturnType<typeof setup>;
  const NOW = new Date('2026-12-21T00:00:00.000Z');
  const holds = ({ deps }: Setup) => creatorHoldsSlot(deps.db, 'u_1', 1);
  const ticketStates = ({ deps }: Setup) =>
    deps.db
      .select()
      .from(schema.jobTickets)
      .all()
      .map((row) => row.terminalState);
  const ledger = ({ deps }: Setup) => deps.db.select().from(schema.budgetLedger).all();
  const reserveBudget = ({ deps }: Setup) =>
    reserve({ db: deps.db, jobId: 'j_1', at: new Date(at), zone: deps.config.resetZoneDefault });
  const end = ({ deps }: Setup, state: 'cancelled' | 'failed', releasedAt: string | null) =>
    deps.db.update(schema.jobs).set({ state, terminalAt: at, releasedAt }).where(eq(schema.jobs.id, 'j_1')).run();

  it('gives the slot back when the ticket of a job cancelled earlier is closed, and starts the waiting job', async () => {
    const s = setup('running', [142], 'aiur');
    reserveBudget(s);
    end(s, 'cancelled', at);
    s.deps.db
      .insert(schema.jobs)
      .values({ ...s.job(), id: 'j_2', state: 'queued', releasedAt: null, aiurRepo: null, aiurIssueNumber: null })
      .run();
    const admit = () => tick(s.lifecycle, NOW);

    // A worker may still be on an open ticket.
    await s.poll(false);
    expect(holds(s)).toBe(true);
    expect(admit()).toEqual([]);

    const before = { job: s.job(), ledger: ledger(s) };
    s.set(142, { state: 'closed', outcome: 'cancelled' });
    await s.poll(false);
    expect(ticketStates(s)).toEqual(['cancelled']);
    expect({ job: s.job(), ledger: ledger(s) }).toEqual(before);
    expect(admit()).toEqual(['j_2']);
  });

  it('keeps an unsettled reservation held while it gives the slot back', async () => {
    const s = setup('running', [142], 'aiur');
    reserveBudget(s);
    end(s, 'cancelled', null);
    s.set(142, { state: 'closed', outcome: 'cancelled' });
    await s.poll(false);
    expect(holds(s)).toBe(false);
    expect(s.job().releasedAt).toBeNull();
    expect(ledger(s).map(({ kind }) => kind)).toEqual(['reservation']);
  });

  it('gives the slot back when a ticket fails', async () => {
    const s = setup('running');
    s.set(142, { state: 'closed', outcome: 'failed' });
    await s.poll();
    expect(s.job().state).toBe('failed');
    expect(holds(s)).toBe(false);
  });

  it('ends a live aiur job whose ticket closed while aiur is off, without releasing its cost', async () => {
    const s = setup('running', [142], 'aiur');
    reserveBudget(s);
    s.set(142, { state: 'closed', outcome: 'cancelled' });
    await s.poll(true);
    expect(s.job().state).toBe('running');

    await s.poll(false);
    expect(s.job()).toMatchObject({ state: 'cancelled', releasedAt: null });
    expect(holds(s)).toBe(false);
    expect(ledger(s).map(({ kind }) => kind)).toEqual(['reservation']);
  });

  it('keeps the other tickets of a poll going when one cannot be read', async () => {
    const s = setup('running', [142, 143], 'aiur');
    end(s, 'failed', at);
    s.set(143, { state: 'closed', outcome: 'delivered' });
    s.runner.read.mockRejectedValueOnce(new Error('github down'));
    await s.poll(false);
    expect(ticketStates(s)).toEqual([null, 'done']);
    expect(holds(s)).toBe(true);
  });

  it('records the ticket as cancelled when aiur is off and the cancel falls back to the label', async () => {
    const s = setup('running', [142], 'aiur');
    const setStateLabel = vi.fn(async () => undefined);
    const instance = createApp(s.deps);
    instance.route(
      '/api/v1/jobs',
      createControlsRoutes({ daemonFor: async () => null, issues: () => ({ setStateLabel }) }),
    );
    expect((await instance.request('/api/v1/jobs/j_1/cancel', { method: 'POST', headers: asUser('u_1') })).status).toBe(
      200,
    );
    expect(setStateLabel).toHaveBeenCalledOnce();
    expect(ticketStates(s)).toEqual(['cancelled']);
    expect(s.job()).toMatchObject({ state: 'cancelled', releasedAt: null });
    expect(holds(s)).toBe(false);
  });
});
