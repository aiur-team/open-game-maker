import { EXTERNAL_WORKER_LABEL } from '@ogm/contracts';
import { migrate, openDb, schema } from '@ogm/db';
import { skillPack } from '@ogm/game-repo-template';
import { expect, it, onTestFinished, vi } from 'vitest';

import { createIntake } from '../../src/intake/file-job.js';
import { createWorkEventLog } from '../../src/work/events.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { workRunnerIntake } from '../../src/work/intake.js';
import { fakeGitHub } from '../work/fake-github.js';

const NOW = '2026-12-29T10:00:00.000Z';
const REPO = 'owner/game';
const T1 = { key: 'T1', title: 'Light the lamps', skills: ['gm-core'], dependsOn: [], acceptanceCriteria: ['lit'] };
const T2 = { key: 'T2', title: 'Add the harbour', skills: [], dependsOn: ['T1'], acceptanceCriteria: ['boats'] };
const plan = (tickets: unknown[], title = 'Lantern Bay') =>
  JSON.stringify({ title, summary: 'Relight the harbour.', scope: { included: [], excluded: [] }, tickets });

function setup(tickets: unknown[] = [T1, T2]) {
  const { sqlite, db } = openDb(':memory:');
  migrate({ sqlite });
  db.insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Lantern Bay',
      slug: 'lantern-bay',
      visibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'game',
      githubPath: 'games/lantern-bay',
      repoVisibility: 'private',
      createdAt: NOW,
    })
    .run();
  db.insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'new_game',
      complexity: 3,
      state: 'admitted',
      worker: 'external',
      start: 'now',
      slot: 'new_game',
      plan: plan(tickets),
      reservation: JSON.stringify({ amountMicroUsd: 1_000_000, sizeClass: 'large', confidence: 'low' }),
      hardCapMicroUsd: 2_000_000,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  const github = fakeGitHub();
  const blockBy = vi.fn(async () => undefined);
  const unblockBy = vi.fn(async () => undefined);
  const wake = vi.fn(async () => undefined);
  const failJob = vi.fn();
  const issues = { ...github.client, blockBy, unblockBy };
  const runner = createGitHubWorkRunner({
    issues,
    request: github.request,
    events: createWorkEventLog(db),
    wakeWorker: wake,
  });
  const stopped = vi.fn(() => false);
  const intake = createIntake({
    db,
    stopped,
    ...workRunnerIntake(runner, issues, github.request, REPO, wake),
    skillPack: skillPack(),
    failJob,
    now: () => new Date(NOW),
    sleep: async () => undefined,
  });
  onTestFinished(() => {
    intake.stop();
    sqlite.close();
  });
  const revise = (next: unknown[], title?: string) =>
    db
      .update(schema.jobs)
      .set({ plan: plan(next, title), state: 'admitted' })
      .run();
  const job = () => db.select().from(schema.jobs).get()!;
  const rows = () => db.select().from(schema.jobTickets).all();
  return { db, stopped, github, runner, intake, blockBy, unblockBy, wake, failJob, revise, job, rows };
}

const queueLabels = (labels: string[]) => labels.filter((label) => /^(agent:|source:|slot:)|:todo$/u.test(label));

it('files the request and its tickets in order, and nobody from the studio can claim one', async () => {
  const t = setup([T2, T1]);
  expect(await t.intake.fileJob('j_1')).toEqual({ filed: true, issues: [1, 2, 3] });
  expect([...t.github.issues.values()].map(({ title }) => title)).toEqual([
    'Lantern Bay',
    'Light the lamps',
    'Add the harbour',
  ]);
  expect(t.github.issues.get(3)!.body).toContain('Blocked by #2');
  expect(t.github.issues.get(3)!.body).toContain('Refs #1');
  expect(t.blockBy.mock.calls).toEqual([[REPO, 3, 2, { skipClosed: true }]]);
  expect(t.job()).toMatchObject({ state: 'filed', aiurRepo: REPO, aiurIssueNumber: 1 });
  for (const issue of t.github.issues.values()) expect(queueLabels(issue.labels)).toEqual([]);

  // The one door into the studio's queue stays shut for these tickets, whoever knocks.
  for (const issue of [2, 3]) {
    expect(t.github.issues.get(issue)!.labels).toContain(EXTERNAL_WORKER_LABEL);
    expect(await t.runner.start({ repo: REPO, issue }, `try-${issue}`)).toMatchObject({ applied: false });
    expect(queueLabels(t.github.issues.get(issue)!.labels)).toEqual([]);
  }
  expect(t.wake).not.toHaveBeenCalled();
});

it('follows a revision: rewrites, adds, drops and takes back tickets', async () => {
  const t = setup();
  await t.intake.fileJob('j_1');
  const T3 = { ...T1, key: 'T3', title: 'Add a storm' };
  t.revise([{ ...T1, title: 'Light every lamp' }, T3], 'Lantern Cove');
  expect(await t.intake.fileJob('j_1')).toEqual({ filed: true, issues: [1, 2, 4] });
  expect(t.github.issues.get(1)!.title).toBe('Lantern Cove');
  expect(t.github.issues.get(2)).toMatchObject({ title: 'Light every lamp', state: 'open' });
  expect(t.github.issues.get(3)).toMatchObject({ state: 'closed', state_reason: 'not_planned' });
  expect(t.github.issues.get(4)).toMatchObject({ title: 'Add a storm', state: 'open' });
  expect(t.rows().map(({ key }) => key)).toEqual(['new-game', 'T1', 'T3']);

  t.revise([T1, T2, T3]);
  expect(await t.intake.fileJob('j_1')).toEqual({ filed: true, issues: [1, 2, 3, 4] });
  expect(t.github.issues.get(3)).toMatchObject({ state: 'open' });
  expect(t.github.issues.size).toBe(4);
  // A dependency that the plan gave up is taken off the ticket too.
  t.unblockBy.mockClear();
  t.revise([T1, { ...T2, dependsOn: [] }, T3]);
  await t.intake.fileJob('j_1');
  expect(t.unblockBy).toHaveBeenCalledWith(REPO, 3, 2);
});

it('files nothing while an admin has stopped the agents (#3721)', async () => {
  const t = setup();
  t.stopped.mockReturnValue(true);
  expect(await t.intake.fileJob('j_1')).toEqual({ deferred: 'stopped' });
  expect([t.job().state, t.github.issues.size]).toEqual(['admitted', 0]);
  t.stopped.mockReturnValue(false);
  expect(await t.intake.fileJob('j_1')).toMatchObject({ filed: true });
});

it('goes on after GitHub failed half way, without a second ticket', async () => {
  const t = setup();
  t.blockBy.mockRejectedValueOnce(new Error('GitHub is down'));
  expect(await t.intake.fileJob('j_1')).toEqual({ deferred: 'github' });
  expect(t.job().state).toBe('admitted');
  t.github.loseCreateAcks(1);
  expect(await t.intake.fileJob('j_1')).toEqual({ filed: true, issues: [1, 2, 3] });
  expect(t.blockBy).toHaveBeenCalledTimes(2);
  expect(t.github.issues.size).toBe(3);
});

it('says why a plan cannot be filed', async () => {
  const t = setup([T2]);
  expect(await t.intake.fileJob('j_1')).toEqual({
    failed: 'preflight',
    reasons: ['unknown plan ticket dependency T1'],
  });
  expect(t.failJob).toHaveBeenCalledWith('j_1');
  expect(t.github.issues.size).toBe(0);
});
