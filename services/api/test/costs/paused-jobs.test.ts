import type { WorkRef } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { createActionsSwitch } from '../../src/costs/actions-switch.js';
import { resumeTarget, stopTarget } from '../../src/costs/controls.js';
import { syncPausedJobs } from '../../src/costs/paused-jobs.js';
import { setup as jobSetup } from '../jobs/work-setup.js';
import { makeDeps } from '../helpers.js';

const NOW = new Date('2026-12-18T11:00:00.000Z');
const by = { userId: 'u_1' };

function setup(tickets = [142]) {
  const world = jobSetup('running', tickets);
  const pause = vi.fn<(ref: WorkRef) => Promise<boolean>>(async () => true);
  const { deps, lifecycle, runner } = world;
  deps.registry.workRunner = { ...runner, pause };
  return {
    ...world,
    pause,
    stop: () => stopTarget(deps.db, 'agents', by, NOW),
    resume: () => resumeTarget(deps.db, 'agents', { resetsAt: '2027-01-01T00:00:00.000Z' }, by, NOW),
    sync: () => syncPausedJobs(deps, lifecycle, NOW),
    noted: () => deps.db.select().from(schema.costPausedJobs).all(),
  };
}

describe('running builds when an admin stops the agents', () => {
  it('leaves builds alone while nothing is stopped', async () => {
    const { sync, job, pause } = setup();
    await sync();
    expect(job().state).toBe('running');
    expect(pause).not.toHaveBeenCalled();
  });

  it('pauses the build with a reason, stops its worker once, and goes on from there afterwards', async () => {
    const { stop, resume, sync, job, pause, runner, noted } = setup([142, 143]);
    pause.mockImplementation(async ({ issue }) => issue === 142); // 143 waits for review: no worker to stop
    stop();
    await sync();
    await sync();
    expect(job()).toMatchObject({ state: 'paused_budget', pausedReason: 'admin' });
    expect(pause.mock.calls.map(([ref]) => ref.issue)).toEqual([142, 143]);
    expect(runner.message).not.toHaveBeenCalled();
    resume();
    await sync();
    await sync();
    expect(job()).toMatchObject({ state: 'running', pausedReason: null });
    expect(runner.message).toHaveBeenCalledTimes(1);
    expect(runner.message.mock.calls[0]).toMatchObject([
      { repo: 'owner/games', issue: 142 },
      expect.stringContaining('turned the agents back on'),
      `cost-resume-j_1-${NOW.getTime()}`,
    ]);
    expect(noted()).toEqual([]);
  });

  it('tries again after GitHub was away, also when the process restarted in between', async () => {
    const { stop, resume, sync, job, pause, runner } = setup();
    pause.mockRejectedValueOnce(new Error('down'));
    stop();
    await sync();
    expect(job().state).toBe('paused_budget');
    await sync();
    expect(pause).toHaveBeenCalledTimes(2);
    resume();
    runner.message.mockRejectedValueOnce(new Error('down'));
    await sync();
    expect(job().state).toBe('paused_budget'); // never shown as running without a worker
    await sync();
    expect(job().state).toBe('running');
  });

  it('stops the worker of a runner job whose queueing event was lost in a restart (#3444)', async () => {
    const { deps, stop, sync, pause } = setup();
    deps.db.delete(schema.workEvents).run();
    stop();
    await sync();
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('starts nothing again for a build that was cancelled meanwhile', async () => {
    const { deps, stop, resume, sync, runner, noted } = setup();
    stop();
    await sync();
    deps.db.update(schema.jobs).set({ state: 'cancelled' }).run();
    resume();
    await sync();
    expect(runner.message).not.toHaveBeenCalled();
    expect(noted()).toEqual([]);
  });
});

describe('the switch of GitHub Actions', () => {
  // Recorded shapes of GitHub's answers; the ids are invented.
  function github() {
    const workflows = [
      { id: 1, state: 'active' },
      { id: 2, state: 'disabled_manually' },
      { id: 3, state: 'active' },
    ];
    const request = vi.fn(async (route: string, parameters: Record<string, unknown>) => {
      const found = workflows.find(({ id }) => id === parameters.workflow_id);
      if (route.endsWith('/disable')) found!.state = 'disabled_manually';
      if (route.endsWith('/enable')) found!.state = 'active';
      return { status: 200, data: found ? undefined : { workflows } } as never;
    });
    return { request, states: () => workflows.map(({ state }) => state[0]).join('') };
  }

  it('turns off what runs, and turns on again only that, also after a restart', async () => {
    const { db } = makeDeps();
    const { request, states } = github();
    const fresh = () => createActionsSwitch(db, request, ['o/r']);
    await fresh().off();
    await fresh().off();
    expect(states()).toBe('ddd');
    await fresh().on();
    expect(states()).toBe('ada');
    const calls = request.mock.calls.length;
    await fresh().on();
    expect(request).toHaveBeenCalledTimes(calls); // nothing to turn on: GitHub is not asked
  });
});
