import { EXTERNAL_WORKER_LABEL, MAX_PLAN_STEPS } from '@ogm/contracts';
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

function setup(tickets: unknown[] = [T1, T2], kind: 'new_game' | 'feature' = 'new_game') {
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
      kind,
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
  const links = new Map<number, number[]>();
  const blockersOf = (issue: number) => links.get(issue) ?? [];
  const blockBy = vi.fn(
    async (_repo: string, issue: number, blocker: number) => void links.set(issue, [...blockersOf(issue), blocker]),
  );
  const unblockBy = vi.fn(async (_repo: string, issue: number, blocker: number) => {
    links.set(
      issue,
      blockersOf(issue).filter((number) => number !== blocker),
    );
  });
  const blockers = vi.fn(async (_repo: string, issue: number) => blockersOf(issue));
  const wake = vi.fn(async () => undefined);
  const failJob = vi.fn();
  const issues = { ...github.client, blockBy, unblockBy, blockers };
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
  return { db, stopped, github, runner, intake, blockBy, unblockBy, links, wake, failJob, revise, job, rows };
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
  expect(t.job()).toMatchObject({ state: 'filed', backend: 'github', aiurRepo: REPO, aiurIssueNumber: 1 });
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
    reasons: ['unknown plan ticket dependency T1: it is no step of this plan, and no ticket like #12'],
  });
  expect(t.failJob).toHaveBeenCalledWith('j_1');
  expect(t.github.issues.size).toBe(0);
});

it('files the longest plan with every wait, and queues none of it for the studio', async () => {
  const steps = Array.from({ length: MAX_PLAN_STEPS }, (_, index) => ({
    ...T1,
    key: `S${index}`,
    dependsOn: [index - 1, index - 7].filter((need) => need >= 0).map((need) => `S${need}`),
  }));
  const t = setup(steps);
  expect(await t.intake.fileJob('j_1')).toMatchObject({ filed: true });
  expect(t.github.issues.size).toBe(MAX_PLAN_STEPS + 1);
  // Issue 1 is the request, so step n is issue n + 2.
  for (const [index, { dependsOn }] of steps.entries())
    expect(t.links.get(index + 2) ?? []).toEqual(dependsOn.map((need) => Number(need.slice(1)) + 2));

  for (const { labels } of t.github.issues.values()) expect(queueLabels(labels)).toEqual([]);
  expect(t.wake).not.toHaveBeenCalled();
  const tries = [...t.github.issues.keys()]
    .slice(1)
    .map((issue) => t.runner.start({ repo: REPO, issue }, `try-${issue}`));
  for (const receipt of await Promise.all(tries)) expect(receipt).toMatchObject({ applied: false });

  // Taken up again after it lost its rows, it finds the oldest tickets too, behind GitHub's first page of 100.
  t.db.delete(schema.jobTickets).run();
  t.revise(steps);
  expect(await t.intake.fileJob('j_1')).toMatchObject({ filed: true });
  expect(t.github.issues.size).toBe(MAX_PLAN_STEPS + 1);
});

it('takes a wait for a ticket outside the plan, and names one in another repository to nobody', async () => {
  const t = setup([T1, { ...T2, dependsOn: ['T1', '#12', 'kit/lantern#7', 'ari/cove#8'] }]);
  expect(await t.intake.fileJob('j_1')).toEqual({ filed: true, issues: [1, 2, 3] });
  const { body } = t.github.issues.get(3)!;
  expect(body).toContain('Blocked by #2\n\nWaits for #12\nWaits for a ticket in another repository\n\nRefs #1');
  expect(body).not.toMatch(/kit|ari\/|cove|#7|#8/u);
  expect(t.links.get(3)).toEqual([2]);
});

it.each([
  [[{ ...T1, dependsOn: ['T2', '#12'] }, T2], 'plan ticket dependency cycle at T1'],
  [[{ ...T1, dependsOn: ['#12x'] }], 'unknown plan ticket dependency #12x'],
])('still refuses a loop and a mistyped key beside a ticket reference', async (tickets, reason) => {
  const t = setup(tickets);
  expect(await t.intake.fileJob('j_1')).toEqual({ failed: 'preflight', reasons: [expect.stringContaining(reason)] });
  expect(t.github.issues.size).toBe(0);
});

// #5036: the steps of a plan for a game that exists can have their tickets already, and those belong to someone.
it('files a plan for a game that exists beside the tickets it points at, and a start request queues none of it', async () => {
  const old = { key: 'OLD', issue: 1, skills: [], dependsOn: ['T1'], acceptanceCriteria: [] };
  const t = setup([old, T1, { ...T2, dependsOn: ['T1', 'OLD'] }], 'feature');
  await t.github.client.create(REPO, { title: 'Paint the pier', body: 'Blue.', labels: ['agent:queued'] });
  const before = structuredClone(t.github.issues.get(1));

  expect(await t.intake.fileJob('j_1')).toEqual({ filed: true, issues: [2, 3, 4] });
  expect(t.github.issues.size).toBe(4);
  expect(t.github.issues.get(1)).toEqual(before);
  // Not recorded as this plan's own, so stopping the plan cannot close it.
  expect(t.rows().map(({ key, issueNumber }) => [key, issueNumber])).toEqual([
    ['new-game', 2],
    ['T1', 3],
    ['T2', 4],
  ]);
  expect(t.links.get(4)).toEqual([3, 1]);
  expect(t.github.issues.get(2)).toMatchObject({ title: 'Lantern Bay' });
  for (const issue of [2, 3, 4]) {
    const labels = () => t.github.issues.get(issue)!.labels;
    expect(labels()).toContain(EXTERNAL_WORKER_LABEL);
    expect(labels()).not.toContain('request:new-game');
    expect(await t.runner.start({ repo: REPO, issue }, `try-${issue}`)).toMatchObject({ applied: false });
    expect(queueLabels(labels())).toEqual([]);
  }
  expect(t.wake).not.toHaveBeenCalled();
});
