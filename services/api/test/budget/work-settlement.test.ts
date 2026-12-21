import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { startUsageReconciler, type UsageReconcilerDeps } from '../../src/budget/aiur-usage.js';
import { reserve } from '../../src/budget/ledger.js';
import { markRunning, markTerminal } from '../../src/jobs/spend-cap.js';
import { markJobTerminal } from '../../src/jobs/terminal.js';
import { makeDeps } from '../helpers.js';

const NOW = new Date('2026-12-18T10:00:00.000Z');

// A job worked through the GitHub label queue (#3428) has no aiur usage to wait for: its reservation settles at the
// terminal, once, whichever path ends it, and the usage reconciler never asks a daemon about it.
function setup(backend: 'work' | 'aiur') {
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
      reservation: '{"amountMicroUsd":4000000,"sizeClass":"medium","confidence":"low"}',
      hardCapMicroUsd: 4_000_000,
      aiurRepo: 'Owner/Game',
      aiurIssueNumber: 142,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  reserve({ db: base.db, jobId: 'j_1', at: NOW, zone: 'America/Los_Angeles' });
  // The stored backend: the runner queued this ticket, so its work_events row names the job's dispatch.
  if (backend === 'work')
    base.db
      .insert(schema.workEvents)
      .values({ repo: 'owner/game', issue: 142, kind: 'ticket.queued', at: NOW.toISOString(), detail: '{}' })
      .run();
  const daemonFor = vi.fn(async () => null);
  const deps: UsageReconcilerDeps = {
    db: base.db,
    sqlite: base.sqlite,
    events: base.events,
    defaults: { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' },
    daemonFor,
    applyUsage: vi.fn(),
    now: () => NOW,
    log: base.log,
  };
  const kinds = () =>
    base.db
      .select()
      .from(schema.budgetLedger)
      .all()
      .map(({ kind }) => kind);
  const restart = async () => {
    const reconciler = startUsageReconciler(deps);
    await reconciler.idle();
    reconciler.stop();
  };
  const job = () => base.db.select().from(schema.jobs).get()!;
  return { deps, daemonFor, kinds, restart, job };
}

describe('work runner settlement', () => {
  it.each(['done', 'failed', 'cancelled'] as const)(
    'releases a work-backed job once when it ends %s, across a restart',
    async (terminal) => {
      const { deps, daemonFor, kinds, restart, job } = setup('work');
      markRunning(deps, 'j_1');
      await restart();
      // The intake and triage paths end a job through markJobTerminal; it must not wait for usage that never comes.
      markJobTerminal(deps, 'j_1', terminal);
      expect(job()).toMatchObject({ state: terminal, releasedAt: NOW.toISOString() });
      await restart();
      await restart();
      expect(kinds()).toEqual(['reservation', 'release']);
      expect(daemonFor).not.toHaveBeenCalled();
    },
  );

  it('releases once when the poller ends the job and the reconciler sees it after a restart', async () => {
    const { deps, kinds, restart } = setup('work');
    markTerminal(deps, 'j_1', 'done');
    await restart();
    expect(kinds()).toEqual(['reservation', 'release']);
  });

  it('still waits for usage on an aiur-dispatched job', async () => {
    const { deps, daemonFor, kinds, restart, job } = setup('aiur');
    markJobTerminal(deps, 'j_1', 'cancelled');
    await restart();
    expect(job().releasedAt).toBeNull();
    expect(kinds()).toEqual(['reservation']);
    expect(daemonFor).toHaveBeenCalled();
  });
});
