import { AiurHttpError, type AiurClient, type TicketUsage } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

import {
  reconcileJob,
  startUsageReconciler,
  type ApplyUsage,
  type UsageReconcilerDeps,
} from '../../src/budget/aiur-usage.js';
import { reserve } from '../../src/budget/ledger.js';
import { netCharges } from '../../src/budget/allowance.js';
import { activeJobsForSlug } from '../../src/jobs/repo.js';
import { markTerminal } from '../../src/jobs/spend-cap.js';
import { markJobTerminal } from '../../src/jobs/terminal.js';
import { makeDeps } from '../helpers.js';

const NOW = new Date('2026-11-01T22:00:00.000Z');

function usage(total = '0.734512', coverage = 'complete', session = total): TicketUsage {
  const measure = (amount: string) => ({
    tokens: 184_210,
    provider_reported: { USD: '0.000000' },
    api_equivalent: { amount: { USD: amount }, coverage: { status: coverage, known: 1, unknown: 0 } },
  });
  return {
    contract: 'aiur.ticket_usage',
    contract_version: 1,
    schema_version: 1,
    ticket: { owner: 'owner', repository: 'game', identifier: '142' },
    currency: 'USD',
    state: 'available',
    authority: {},
    freshness: {},
    totals: measure(total),
    by_model: [],
    by_provider: [],
    sessions: [{ ...measure(session), run_id: 'r_8f3c', by_model: [], by_provider: [] }],
  };
}

function setup(input: { usage?: () => Promise<TicketUsage>; applyUsage?: ApplyUsage } = {}) {
  const base = makeDeps();
  base.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_game_owner',
      title: 'Game',
      // The game's slug keys its daemon.
      slug: 'owner-game',
      visibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'game',
      repoVisibility: 'private',
      createdAt: NOW.toISOString(),
    })
    .run();
  base.db
    .insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'feature',
      complexity: 2,
      state: 'running',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Feature',
        summary: 'Build it',
        scope: { included: ['feature'], excluded: [] },
        tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['works'] }],
      }),
      reservation: '{"amountMicroUsd":4000000,"sizeClass":"medium","confidence":"low"}',
      hardCapMicroUsd: 4_000_000,
      aiurRepo: 'owner/game',
      aiurIssueNumber: 142,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  reserve({ db: base.db, jobId: 'j_1', at: NOW, zone: 'America/Los_Angeles' });
  const usageCall = input.usage ?? vi.fn().mockResolvedValue(usage());
  const applyUsage = input.applyUsage ?? vi.fn();
  const deps: UsageReconcilerDeps = {
    db: base.db,
    sqlite: base.sqlite,
    events: base.events,
    defaults: { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' },
    daemonFor: async () => ({ usage: usageCall }) as unknown as AiurClient,
    applyUsage,
    now: () => NOW,
    log: base.log,
  };
  return { base, deps, usageCall, applyUsage };
}

describe('aiur usage reconciliation', () => {
  it('resolves the daemon for the individual job when reconciling usage', async () => {
    const { deps, usageCall } = setup();
    const daemonFor = vi.fn(async () => ({ usage: usageCall }) as unknown as AiurClient);
    deps.daemonFor = daemonFor;
    await reconcileJob(deps, 'j_1');
    expect(daemonFor).toHaveBeenCalledWith('g_1', 'j_1');
  });
  it('upserts each run and stores the exact aggregate', async () => {
    const { base, deps, applyUsage } = setup();

    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ usageMicroUsd: 734_512, coverage: 'complete' });

    expect(base.db.select().from(schema.usageSamples).all()).toEqual([
      expect.objectContaining({
        jobId: 'j_1',
        runId: 'r_8f3c',
        repo: 'owner/game',
        issue: 142,
        apiEquivalentMicro: 734_512,
        providerReportedMicro: 0,
        coverageStatus: 'complete',
      }),
    ]);
    expect(base.db.select().from(schema.jobs).get()).toMatchObject({
      usageMicroUsd: 734_512,
      usageCoverage: 'complete',
      aiurRunId: 'r_8f3c',
    });
    expect(applyUsage).toHaveBeenCalledWith(expect.objectContaining({ id: 'j_1' }), {
      usageMicroUsd: 734_512,
      pessimisticMicroUsd: 734_512,
      coverageStatus: 'complete',
    });
  });

  it('charges the job creator with usage labelled as an aiur estimate (core#1414)', async () => {
    const { base, deps } = setup({ usage: async () => usage('0.734512', 'partial') });

    await reconcileJob(deps, 'j_1');

    expect(base.db.select().from(schema.budgetLedger).where(eq(schema.budgetLedger.kind, 'usage')).all()).toEqual([
      expect.objectContaining({
        userId: 'u_1',
        jobId: 'j_1',
        amountMicroUsd: 734_512,
        aiurRunId: 'r_8f3c',
        note: 'estimate: aiur api_equivalent, coverage partial',
      }),
    ]);
  });

  it.each([
    ['owner', 'other-owner'],
    ['repository', 'other-repository'],
    ['identifier', '143'],
  ] as const)('rejects usage with a different ticket %s', async (field, value) => {
    const report = usage();
    report.ticket[field] = value;
    const { base, deps, applyUsage } = setup({ usage: async () => report });

    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ skipped: 'usage_ticket_mismatch' });

    expect(base.db.select().from(schema.usageSamples).all()).toEqual([]);
    expect(
      base.db
        .select()
        .from(schema.budgetLedger)
        .all()
        .map(({ kind }) => kind),
    ).toEqual(['reservation']);
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(0);
    expect(applyUsage).not.toHaveBeenCalled();
  });

  it('never lowers the stored job total', async () => {
    let current = usage();
    const { base, deps } = setup({ usage: async () => current });
    await reconcileJob(deps, 'j_1');
    current = usage('0.650000', 'complete', '0.650000');

    await reconcileJob(deps, 'j_1');

    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(734_512);
  });

  it('passes the reservation as pessimistic usage for incomplete coverage', async () => {
    const applyUsage = vi.fn();
    const { deps } = setup({ usage: async () => usage('1.100000', 'partial'), applyUsage });

    await reconcileJob(deps, 'j_1');

    expect(applyUsage).toHaveBeenCalledWith(expect.objectContaining({ id: 'j_1' }), {
      usageMicroUsd: 1_100_000,
      pessimisticMicroUsd: 4_000_000,
      coverageStatus: 'partial',
    });
  });

  it.each([
    ['ok', 'complete', 734_512],
    ['partial', 'partial', 4_000_000],
  ])('uses ticket state %s when Aiur knows the prices', async (state, coverage, pessimisticMicroUsd) => {
    const report = usage('0.734512', 'known');
    report.state = state;
    const { deps, applyUsage } = setup({ usage: async () => report });

    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ usageMicroUsd: 734_512, coverage });

    expect(applyUsage).toHaveBeenCalledWith(expect.objectContaining({ id: 'j_1' }), {
      usageMicroUsd: 734_512,
      pessimisticMicroUsd,
      coverageStatus: coverage,
    });
  });

  it('keeps usage without a run in the cap total and writes ledger rows only for identified runs', async () => {
    const report = usage('0.900000', 'known', '0.700000');
    report.state = 'partial';
    report.sessions.push({ ...usage('0.200000', 'known').sessions[0]!, run_id: null });
    const { base, deps, applyUsage } = setup({ usage: async () => report });

    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ usageMicroUsd: 900_000, coverage: 'partial' });

    expect(base.db.select().from(schema.jobs).get()).toMatchObject({ aiurRunId: 'r_8f3c' });
    expect(base.db.select().from(schema.usageSamples).all()).toEqual([
      expect.objectContaining({ runId: 'r_8f3c', apiEquivalentMicro: 700_000 }),
    ]);
    expect(base.db.select().from(schema.budgetLedger).where(eq(schema.budgetLedger.kind, 'usage')).all()).toEqual([
      expect.objectContaining({ aiurRunId: 'r_8f3c', amountMicroUsd: 700_000 }),
    ]);
    expect(applyUsage).toHaveBeenCalledWith(expect.objectContaining({ id: 'j_1' }), {
      usageMicroUsd: 900_000,
      pessimisticMicroUsd: 4_000_000,
      coverageStatus: 'partial',
    });
  });

  it('preserves the high-water mark when a lower ticket total adds identified usage', async () => {
    let report = usage('0.900000', 'known', '0.700000');
    report.state = 'partial';
    report.sessions.push({ ...usage('0.200000', 'known').sessions[0]!, run_id: null });
    const { base, deps } = setup({ usage: async () => report });
    await reconcileJob(deps, 'j_1');

    report = usage('0.800000', 'known');
    report.state = 'partial';
    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ usageMicroUsd: 900_000, coverage: 'partial' });
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(900_000);
  });

  it('truncates sub-micro-dollar precision at the run and ticket boundaries', async () => {
    const report = usage('0.9345140', 'complete', '0.7345129');
    report.sessions[0]!.provider_reported.USD = '0.1000009';
    report.sessions.push({ ...usage('0.2000011').sessions[0]!, run_id: 'r_other' });
    const { base, deps } = setup({ usage: async () => report });

    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ usageMicroUsd: 934_514, coverage: 'complete' });

    expect(
      base.db.select().from(schema.usageSamples).where(eq(schema.usageSamples.runId, 'r_8f3c')).get(),
    ).toMatchObject({
      providerReportedMicro: 100_000,
    });
    const usageRows = base.db.select().from(schema.budgetLedger).where(eq(schema.budgetLedger.kind, 'usage')).all();
    expect(usageRows.reduce((total, row) => total + row.amountMicroUsd, 0)).toBe(934_513);
  });

  it.each([
    [503, 'usage_unavailable'],
    [404, 'usage_not_found'],
  ] as const)('skips retryable usage error %s %s', async (status, code) => {
    const { base, deps } = setup({
      usage: async () => {
        throw new AiurHttpError(status, code, code, 'http://127.0.0.1:4101');
      },
    });

    await expect(reconcileJob(deps, 'j_1')).resolves.toEqual({ skipped: code });
    expect(base.db.select().from(schema.usageSamples).all()).toEqual([]);
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(0);
  });

  it('retries transient terminal usage before releasing reservation and slot once', async () => {
    let usageAvailable = false;
    const { base, deps } = setup({
      usage: async () => {
        if (!usageAvailable) {
          throw new AiurHttpError(503, 'usage_unavailable', 'not ready', 'http://127.0.0.1:4101');
        }
        return usage();
      },
    });
    expect(activeJobsForSlug(base.db, 'owner-game')).toEqual([{ kind: 'feature' }]);
    const lifecycle = { ...deps, events: base.events };
    markTerminal(lifecycle, 'j_1', 'done', { deferRelease: true });
    markTerminal(lifecycle, 'j_1', 'done', { deferRelease: true });
    expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBeNull();

    const reconciler = startUsageReconciler(deps, 60_000);
    await reconciler.idle();
    expect(base.db.select().from(schema.jobs).get()).toMatchObject({ usageMicroUsd: 0, releasedAt: null });

    usageAvailable = true;
    base.events.emit('job.changed', { jobId: 'j_1', gameId: 'g_1', state: 'done' });
    await reconciler.idle();
    reconciler.stop();

    expect(base.db.select().from(schema.jobs).get()).toMatchObject({
      usageMicroUsd: 734_512,
      releasedAt: NOW.toISOString(),
    });
    expect(
      base.db
        .select()
        .from(schema.budgetLedger)
        .all()
        .filter(({ kind }) => kind === 'release'),
    ).toEqual([expect.objectContaining({ amountMicroUsd: 3_265_488 })]);
    expect(activeJobsForSlug(base.db, 'owner-game')).toEqual([]);
  });

  it('defers terminal settlement until usage matches the job ticket regardless of repository casing', async () => {
    const report = usage();
    report.ticket = { owner: 'Owner', repository: 'Other-Game', identifier: '142' };
    const { base, deps } = setup({ usage: async () => report });
    markTerminal({ ...deps, events: base.events }, 'j_1', 'done', { deferRelease: true });

    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    const beforeRetry = base.db.select().from(schema.jobs).get()?.releasedAt;

    report.ticket.repository = 'Game';
    base.events.emit('job.changed', { jobId: 'j_1', gameId: 'g_1', state: 'done' });
    await reconciler.idle();
    reconciler.stop();

    expect(beforeRetry).toBeNull();
    expect(base.db.select().from(schema.jobs).get()).toMatchObject({
      usageMicroUsd: 734_512,
      releasedAt: NOW.toISOString(),
    });
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(734_512);
  });

  it.each(['stale', 'partial'])('waits for a fresh projection when terminal usage state is %s', async (state) => {
    let report = usage('0.200000', 'known');
    report.state = state;
    if (state === 'partial') report.freshness = { status: 'stale' };
    const { base, deps, applyUsage } = setup({ usage: async () => report });
    markTerminal({ ...deps, events: base.events }, 'j_1', 'done', { deferRelease: true });

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const reconciler = startUsageReconciler(deps);
    try {
      await reconciler.idle();
      expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBeNull();
      expect(base.db.select().from(schema.usageSamples).all()).toEqual([]);
      expect(applyUsage).not.toHaveBeenCalled();

      report = usage('0.734512', 'known');
      report.state = 'ok';
      vi.advanceTimersByTime(60_000);
      await reconciler.idle();
      expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBe(NOW.toISOString());
      expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(734_512);
    } finally {
      reconciler.stop();
      vi.useRealTimers();
    }
  });

  it.each([0, 734_512])('settles unresolvable cancelled usage with %i recorded', async (recorded) => {
    const usageCall = vi.fn().mockRejectedValue(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'));
    const { base, deps } = setup({ usage: usageCall });
    const log = vi.fn();
    deps.log = log;
    base.db.update(schema.jobs).set({ state: 'cancelled', usageMicroUsd: recorded }).run();

    const reconciler = startUsageReconciler(deps, 60_000);
    await reconciler.idle();
    reconciler.stop();

    expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBe(NOW.toISOString());
    expect(
      base.db
        .select()
        .from(schema.budgetLedger)
        .all()
        .filter(({ kind }) => kind === 'release')
        .map(({ amountMicroUsd }) => amountMicroUsd),
    ).toEqual(recorded ? [4_000_000 - recorded] : []);
    expect(usageCall).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('defers a real cancellation until unavailable usage is pessimistically reconciled', async () => {
    const usageCall = vi.fn().mockRejectedValue(new AiurHttpError(503, 'usage_unavailable', 'offline', 'daemon'));
    const { base, deps } = setup({ usage: usageCall });
    markJobTerminal({ ...deps, events: base.events }, 'j_1', 'cancelled');
    expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBeNull();

    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    reconciler.stop();

    expect(base.db.select().from(schema.jobs).get()).toMatchObject({ state: 'cancelled', releasedAt: null });
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(4_000_000);
    expect(usageCall).toHaveBeenCalledTimes(1);
  });

  it('releases a terminal job that was never filed', async () => {
    const { base, deps } = setup();
    base.db.update(schema.jobs).set({ aiurRepo: null, aiurIssueNumber: null }).run();
    markJobTerminal({ ...deps, events: base.events }, 'j_1', 'failed');

    expect(base.db.select().from(schema.jobs).get()).toMatchObject({ state: 'failed', releasedAt: NOW.toISOString() });
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(0);
  });

  it('logs HTTP error code and status for unexpected failures', async () => {
    const { deps } = setup({
      usage: async () => {
        throw new AiurHttpError(500, 'unexpected', 'failure', 'daemon');
      },
    });
    const log = vi.fn();
    deps.log = log;
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    reconciler.stop();
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'usage-reconcile-error',
        error: 'AiurHttpError',
        code: 'unexpected',
        status: 500,
      }),
    );
  });

  it('releases the reservation when recorded usage is zero', async () => {
    const usageCall = vi
      .fn()
      .mockResolvedValueOnce(usage('0'))
      .mockRejectedValue(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'));
    const { base, deps } = setup({ usage: usageCall });
    await reconcileJob(deps, 'j_1');
    base.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    reconciler.stop();
    expect(
      base.db
        .select()
        .from(schema.budgetLedger)
        .all()
        .filter(({ kind }) => kind === 'release'),
    ).toEqual([expect.objectContaining({ amountMicroUsd: 4_000_000 })]);
  });

  it('retries a settled job when a later usage event arrives', async () => {
    const usageCall = vi
      .fn()
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(usage());
    const { base, deps } = setup({ usage: usageCall });
    base.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBe(NOW.toISOString());
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(734_512);
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(734_512);
  });

  it('charges usage arriving after a zero sample released the reservation', async () => {
    const usageCall = vi
      .fn()
      .mockResolvedValueOnce(usage('0'))
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(usage());
    const { base, deps } = setup({ usage: usageCall });
    await reconcileJob(deps, 'j_1');
    base.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(734_512);
  });

  it.each([false, true])('releases pessimistic charge after late zero usage (empty sessions: %s)', async (empty) => {
    const zero = usage('0');
    if (empty) zero.sessions = [];
    const usageCall = vi
      .fn()
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(zero);
    const { base, deps } = setup({ usage: usageCall });
    base.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(0);
  });

  it('charges late usage once when it arrives on a different budget day', async () => {
    const usageCall = vi
      .fn()
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(usage());
    const { base, deps } = setup({ usage: usageCall });
    let now = NOW;
    deps.now = () => now;
    base.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    now = new Date(NOW.getTime() + 24 * 60 * 60_000);
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    const ledger = base.db.select().from(schema.budgetLedger).all();
    expect(netCharges(ledger.filter(({ dayKey }) => dayKey === '2026-11-01'))).toBe(0);
    expect(netCharges(ledger.filter(({ dayKey }) => dayKey === '2026-11-02'))).toBe(734_512);
  });

  it('rolls back late usage when its reservation release fails', async () => {
    const usageCall = vi
      .fn()
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(usage());
    const { base, deps } = setup({ usage: usageCall });
    base.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    base.sqlite.exec(
      "CREATE TRIGGER fail_release BEFORE INSERT ON budget_ledger WHEN NEW.kind = 'release' BEGIN SELECT RAISE(ABORT, 'release failed'); END",
    );
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(0);
    expect(base.db.select().from(schema.usageSamples).all()).toEqual([]);
    base.sqlite.exec('DROP TRIGGER fail_release');
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    expect(netCharges(base.db.select().from(schema.budgetLedger).all())).toBe(734_512);
  });

  it('backs off unresolvable active usage and retries when usage becomes available', async () => {
    const usageCall = vi
      .fn()
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(usage());
    const { base, deps } = setup({ usage: usageCall });
    let now = NOW;
    deps.now = () => now;
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    expect(usageCall).toHaveBeenCalledTimes(1);
    now = new Date(NOW.getTime() + 5 * 60_000);
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    expect(usageCall).toHaveBeenCalledTimes(2);
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(734_512);
  });

  it('retries usage after an unresolvable out-of-budget job resumes', async () => {
    const usageCall = vi
      .fn()
      .mockResolvedValueOnce(usage())
      .mockRejectedValueOnce(new AiurHttpError(404, 'usage_unresolvable', 'compacted', 'daemon'))
      .mockResolvedValue(usage('1.000000'));
    const { base, deps } = setup({ usage: usageCall });
    let now = NOW;
    deps.now = () => now;
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    base.db.update(schema.jobs).set({ state: 'paused_budget' }).run();
    base.events.emit('job.stage.changed', { jobId: 'j_1', from: null, to: 'out_of_budget', text: '' });
    await reconciler.idle();
    expect(base.db.select().from(schema.jobs).get()?.releasedAt).toBe(NOW.toISOString());
    base.db.update(schema.jobs).set({ state: 'running', releasedAt: null }).run();
    now = new Date(NOW.getTime() + 5 * 60_000);
    base.events.emit('job.usage.changed', { jobId: 'j_1' });
    await reconciler.idle();
    reconciler.stop();
    expect(usageCall).toHaveBeenCalledTimes(3);
    expect(base.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(1_000_000);
  });
});
