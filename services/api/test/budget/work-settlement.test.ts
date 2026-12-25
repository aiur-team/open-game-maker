import { AiurHttpError, type AiurClient, type TicketUsage } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { startAiurLoops } from '../../src/app/aiur-loops.js';
import { startUsageReconciler, type UsageReconcilerDeps } from '../../src/budget/aiur-usage.js';
import { allowanceRemaining } from '../../src/budget/allowance.js';
import { reserve } from '../../src/budget/ledger.js';
import { finishRun } from '../../src/builds/publish.js';
import { markRunning } from '../../src/jobs/spend-cap.js';
import { markJobTerminal } from '../../src/jobs/terminal.js';
import { makeDeps } from '../helpers.js';
import { usage } from './ticket-usage.js';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const ALLOWANCE = 5_000_000;
const RESERVED = 4_000_000;
const USED = 1_250_000;
const defaults = { dailyAllowanceMicroUsd: ALLOWANCE, resetZone: 'America/Los_Angeles' };

// The backend stored on the job settles its reservation (#3444). Aiur reports what its jobs cost, and only the usage
// reconciler reads that. A job worked through the GitHub label queue (#3428) has no report coming: it settles when it ends.
function setup(backend: 'github' | 'aiur', report: () => Promise<TicketUsage> = async () => usage('1.250000')) {
  const base = makeDeps();
  base.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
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
      state: 'filed',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Feature',
        summary: 'Build it',
        scope: { included: ['feature'], excluded: [] },
        tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['works'] }],
      }),
      reservation: JSON.stringify({ amountMicroUsd: RESERVED, sizeClass: 'medium', confidence: 'low' }),
      hardCapMicroUsd: RESERVED,
      backend,
      aiurRepo: 'Owner/Game',
      aiurIssueNumber: 142,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  reserve({ db: base.db, jobId: 'j_1', at: NOW, zone: defaults.resetZone });
  // What the runner leaves behind when it queues the ticket.
  if (backend === 'github')
    base.db
      .insert(schema.workEvents)
      .values({ repo: 'owner/game', issue: 142, kind: 'ticket.queued', at: NOW.toISOString(), detail: '{}' })
      .run();
  const daemonFor = vi.fn(async () => ({ usage: report }) as unknown as AiurClient);
  const deps: UsageReconcilerDeps = {
    db: base.db,
    sqlite: base.sqlite,
    events: base.events,
    defaults,
    daemonFor,
    applyUsage: vi.fn(),
    now: () => NOW,
    log: base.log,
  };
  const ledger = () =>
    base.db
      .select()
      .from(schema.budgetLedger)
      .all()
      .map(({ kind, amountMicroUsd }) => [kind, amountMicroUsd]);
  const headroom = () => allowanceRemaining({ db: base.db, userId: 'u_1', now: NOW, defaults }).remainingMicroUsd;
  // The API stops and starts: a new reconciler over the same database, only while aiur is on.
  const restart = async (aiurOn = true) => {
    const { usageReconciler } = startAiurLoops(aiurOn, { usageReconciler: () => startUsageReconciler(deps) });
    await usageReconciler?.idle();
    usageReconciler?.stop();
  };
  const job = () => base.db.select().from(schema.jobs).get()!;
  return { base, deps, daemonFor, ledger, headroom, restart, job };
}

describe('a work-runner job', () => {
  it.each(['done', 'failed', 'cancelled'] as const)(
    'releases its reservation once when it ends %s, across restarts',
    async (terminal) => {
      const { deps, daemonFor, ledger, headroom, restart, job } = setup('github');
      markRunning(deps, 'j_1');
      await restart();
      expect(headroom()).toBe(ALLOWANCE - RESERVED);

      markJobTerminal(deps, 'j_1', terminal);
      expect(job()).toMatchObject({ state: terminal, releasedAt: NOW.toISOString() });
      markJobTerminal(deps, 'j_1', terminal);
      await restart();
      await restart();
      expect(ledger()).toEqual([
        ['reservation', RESERVED],
        ['release', RESERVED],
      ]);
      expect(headroom()).toBe(ALLOWANCE);
      expect(daemonFor).not.toHaveBeenCalled();
    },
  );

  // The publisher ends jobs as well, and with aiur off nothing comes after it to settle one.
  it('releases its reservation when the publisher ends it', () => {
    const { base, ledger, headroom, job } = setup('github');
    finishRun(base, 'j_1', 'failed');
    expect(job()).toMatchObject({ state: 'failed', releasedAt: expect.any(String) });
    expect(ledger()).toEqual([
      ['reservation', RESERVED],
      ['release', RESERVED],
    ]);
    expect(headroom()).toBe(ALLOWANCE);
  });

  it('is left alone by the usage reconciler', async () => {
    const { deps, daemonFor, ledger, restart } = setup('github');
    deps.db.update(schema.jobs).set({ state: 'done' }).run();
    await restart();
    expect(daemonFor).not.toHaveBeenCalled();
    expect(ledger()).toEqual([['reservation', RESERVED]]);
  });
});

describe('an aiur job', () => {
  afterEach(() => vi.useRealTimers());
  const settled = [
    ['reservation', RESERVED],
    ['usage', USED],
    ['release', RESERVED - USED],
  ];

  it.each(['done', 'failed', 'cancelled'] as const)(
    'is debited once and released once when it ends %s, across restarts',
    async (terminal) => {
      const { deps, ledger, headroom, restart, job } = setup('aiur');
      markRunning(deps, 'j_1');
      await restart();
      expect(ledger()).toEqual(settled.slice(0, 2));

      markJobTerminal(deps, 'j_1', terminal);
      expect(job()).toMatchObject({ state: terminal, releasedAt: null });
      expect(headroom()).toBe(ALLOWANCE - RESERVED);
      await restart();
      await restart();
      expect(ledger()).toEqual(settled);
      expect(headroom()).toBe(ALLOWANCE - USED);
    },
  );

  // "Not found" is not "free": aiur may only be behind. Releasing here once gave the whole reservation back at no cost.
  it('keeps its reservation while aiur has no usage for it, then settles on the timer without an event', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const report = vi
      .fn<() => Promise<TicketUsage>>()
      .mockRejectedValue(new AiurHttpError(404, 'usage_not_found', 'no usage', 'daemon'));
    const { deps, ledger, headroom, job } = setup('aiur', report);
    markJobTerminal(deps, 'j_1', 'done');
    const reconciler = startUsageReconciler(deps);
    const tick = async () => {
      vi.advanceTimersByTime(60_000);
      await reconciler.idle();
    };
    await reconciler.idle();
    await tick();
    expect(job().releasedAt).toBeNull();
    expect(ledger()).toEqual([['reservation', RESERVED]]);
    expect(headroom()).toBe(ALLOWANCE - RESERVED);

    report.mockResolvedValue(usage('1.250000'));
    await tick();
    await tick();
    reconciler.stop();
    expect(job().releasedAt).toBe(NOW.toISOString());
    expect(ledger()).toEqual(settled);
    expect(headroom()).toBe(ALLOWANCE - USED);
  });

  it('stays reserved while aiur is off and settles once after aiur is back on', async () => {
    const { deps, daemonFor, ledger, headroom, restart } = setup('aiur');
    markJobTerminal(deps, 'j_1', 'cancelled');
    await restart(false);
    expect(daemonFor).not.toHaveBeenCalled();
    expect(ledger()).toEqual([['reservation', RESERVED]]);

    await restart();
    await restart();
    expect(ledger()).toEqual(settled);
    expect(headroom()).toBe(ALLOWANCE - USED);
  });
});
