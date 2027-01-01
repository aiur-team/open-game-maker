import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { migrate, openDb, schema } from '@ogm/db';
import { skillPack } from '@ogm/game-repo-template';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createIntake } from '../../src/intake/file-job.js';
import type { IntakeDeps } from '../../src/intake/types.js';
import { createWorkEventLog } from '../../src/work/events.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { workRunnerIntake } from '../../src/work/intake.js';
import { fakeGitHub } from '../work/fake-github.js';

const NOW = '2026-12-18T10:00:00.000Z';

// With aiur stopped, an admitted job must still end up as one queued issue the fleet tick will launch (#3428).
const T1 = { key: 'T1', skills: ['gm-core'], dependsOn: [] as string[], acceptanceCriteria: ['jumps higher'] };

function seeded(tickets = [T1]) {
  const { sqlite, db } = openDb(':memory:');
  migrate({ sqlite });
  db.insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'QA game',
      slug: 'qa-game',
      visibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'game',
      githubPath: 'games/qa-game',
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
      kind: 'feature',
      complexity: 2,
      state: 'admitted',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Higher jump',
        summary: 'The creator wants a higher jump.',
        scope: { included: ['jump'], excluded: [] },
        tickets,
      }),
      reservation: JSON.stringify({ amountMicroUsd: 1_000_000, sizeClass: 'small', confidence: 'low' }),
      hardCapMicroUsd: 2_000_000,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  const github = fakeGitHub();
  const blockBy = vi.fn(async () => undefined);
  const steps: string[] = [];
  const unblockBy = vi.fn(async () => void steps.push('unblock'));
  const issues = { ...github.client, hasDesignLoopSkill: vi.fn(async () => true), blockBy, unblockBy };
  const events = createWorkEventLog(db);
  const runner = createGitHubWorkRunner({ issues, request: github.request, events });
  const wake = async () => void steps.push('wake');
  const dispatch = workRunnerIntake(runner, issues, github.request, 'owner/game', wake);
  // The API restarted on the same database, with `OGM_WORK_RUNNER` set to `backend`.
  const restart = (backend: IntakeDeps['backend'] = dispatch.backend, extra: Partial<IntakeDeps> = {}) =>
    createIntake({
      db,
      ...dispatch,
      ...extra,
      backend,
      skillPack: skillPack(),
      failJob: () => undefined,
      now: () => new Date(NOW),
    });
  const job = () => db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  const intake = restart(dispatch.backend);
  return { sqlite, db, github, events, runner, intake, restart, job, blockBy, steps };
}

it('files an admitted job as one issue queued for the fleet tick, with no daemon or aiur spend cap', async () => {
  const { sqlite, db, github, runner, intake } = seeded();

  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  expect(await intake.fileJob('j_1')).toEqual({ skipped: 'state:filed' });

  expect(github.issues.size).toBe(1);
  expect(github.issues.get(1)!.labels).toEqual(
    expect.arrayContaining(['feature:gm-j_1', 'agent:todo', 'agent:queued', 'source:app']),
  );
  expect(github.issues.get(1)!.labels.filter((label) => label.startsWith('qa-game:'))).toEqual([]);
  expect(db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()).toMatchObject({
    state: 'filed',
    backend: 'github',
    aiurRepo: 'owner/game',
    aiurIssueNumber: 1,
  });
  expect(await runner.read({ repo: 'owner/game', issue: 1 })).toMatchObject({ state: 'open' });
  intake.stop();
  sqlite.close();
});

// The launcher reads one repository. A game with a repository of its own was refused, so its reports got no worker (#4106).
it('files the ticket of a game in its own repository where the launcher looks, and says where the code is', async () => {
  const { sqlite, db, github, intake } = seeded();
  db.update(schema.games).set({ githubRepo: 'solo', githubPath: '' }).where(eq(schema.games.id, 'g_1')).run();

  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1] });

  const issue = github.issues.get(1)!;
  expect(issue.body).toContain('`owner/solo`');
  expect(issue.labels).toEqual(expect.arrayContaining(['agent:todo', 'agent:queued', 'source:app']));
  expect(issue.labels.some((label) => label.startsWith('game:'))).toBe(true);
  expect(db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()).toMatchObject({
    state: 'filed',
    aiurRepo: 'owner/game',
  });
  intake.stop();
  sqlite.close();
});

// OGM-PROBES: a create whose acknowledgment was lost must be recovered by marker, never posted a second time.
it('recovers a filing whose create acknowledgment was lost without a second issue', async () => {
  const { sqlite, github, intake } = seeded();
  github.loseCreateAcks(1);

  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  expect(github.issues.size).toBe(1);
  expect(github.calls.filter((call) => call === 'POST /repos/{owner}/{repo}/issues')).toHaveLength(1);
  intake.stop();
  sqlite.close();
});

// The API stopped after GitHub took the queue label and before it recorded that. The next pass sees the label and
// queues nothing, so only the job itself can say who works it, and its reservation settles by that (#3444).
it.each(['feature', 'new_game'] as const)('stores the runner on a %s job whose queueing was cut off', async (kind) => {
  const { sqlite, db, github, events, intake, job } = seeded();
  db.update(schema.jobs).set({ kind }).run();
  vi.spyOn(events, 'record').mockImplementationOnce(() => {
    throw new Error('the API stopped');
  });

  expect(await intake.fileJob('j_1')).toEqual({ deferred: 'github' });
  const queued = [...github.issues.values()].filter((issue) => issue.labels.includes('agent:queued'));
  expect(queued).toHaveLength(1);
  expect(await intake.fileJob('j_1')).toMatchObject({ filed: true });
  expect(db.select().from(schema.workEvents).all()).toEqual([]);
  expect(job()).toMatchObject({ state: 'filed', backend: 'github', aiurIssueNumber: queued[0]!.number });
  intake.stop();
  sqlite.close();
});

// The launcher holds a ticket only on a GitHub blocked-by link, so the plan's order must become one before queueing.
it('links a dependent ticket to its blocker before queueing it', async () => {
  const { sqlite, github, intake, blockBy } = seeded([
    T1,
    { key: 'T2', skills: ['gm-core'], dependsOn: ['T1'], acceptanceCriteria: ['lands softly'] },
  ]);

  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1, 2] });
  expect(blockBy.mock.calls).toEqual([['owner/game', 2, 1]]);
  expect(github.issues.get(2)!.labels).toEqual(expect.arrayContaining(['agent:todo', 'agent:queued']));
  intake.stop();
  sqlite.close();
});

function plannerChild() {
  const seed = seeded([{ ...T1, skills: ['gm-core', 'role:gameplay'] }]);
  const { db } = seed;
  const child = db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  db.insert(schema.jobs)
    .values({ ...child, id: 'j_parent', kind: 'new_game', state: 'running', slot: 'new_game' })
    .run();
  db.insert(schema.jobTickets)
    .values({ jobId: 'j_parent', key: 'new-game', issueNumber: 42, repo: 'owner/game', sig: 'parent' })
    .run();
  db.update(schema.jobs)
    .set({ state: 'queued', idempotencyKey: 'planner:j_parent:starter' })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
  return seed;
}

// The launcher skips a blocked child, so a wake before the link is gone leaves it for the ten-minute tick (#3313).
it("wakes the launcher once a planner child's job slot has unblocked it", async () => {
  const { sqlite, db, intake, steps } = plannerChild();
  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  steps.length = 0;

  db.update(schema.jobs).set({ state: 'admitted' }).where(eq(schema.jobs.id, 'j_1')).run();
  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  expect(steps).toEqual(['unblock', 'wake']);
  intake.stop();
  sqlite.close();
});

it('files even a lost-ack QA planner child as parked without queueing a build', async () => {
  const { sqlite, db, github, intake } = plannerChild();
  db.update(schema.games).set({ test: true }).where(eq(schema.games.id, 'g_1')).run();
  github.loseCreateAcks(1);

  expect(await intake.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  expect(github.issues.size).toBe(1);
  const issue = github.issues.get(1)!;
  expect(issue.labels.filter((label) => label.startsWith('agent:'))).toEqual(['agent:parked']);
  expect(issue.labels).toEqual(expect.arrayContaining(['game:qa-game', 'role:gameplay', 'ogm:planner-child']));
  expect(issue.labels).not.toContain('source:app');
  expect(issue.body).toContain('Refs #42');
  expect(db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, 'j_1')).get()).toMatchObject({
    filedAt: NOW,
    todoAt: null,
  });
  expect(db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()).toMatchObject({
    state: 'queued',
    aiurIssueNumber: 1,
  });

  db.update(schema.jobs).set({ state: 'done', releasedAt: NOW }).where(eq(schema.jobs.id, 'j_parent')).run();
  expect(await intake.fileJob('j_1')).toEqual({ skipped: 'staged' });
  expect(issue.labels.filter((label) => label.startsWith('agent:'))).toEqual(['agent:parked']);
  intake.stop();
  sqlite.close();
});

it("files the named QA game's first-playable child to be worked, and its other children parked (#3256)", async () => {
  const { sqlite, db, github, intake, restart } = plannerChild();
  intake.stop();
  db.update(schema.games).set({ test: true }).where(eq(schema.games.id, 'g_1')).run();
  const child = db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  db.update(schema.jobs)
    .set({ plan: JSON.stringify({ ...JSON.parse(child.plan), _firstPlayable: true }) })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
  const qa = restart(undefined, { qaFirstPlayableFile: namingG1() });

  expect(await qa.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  const labels = github.issues.get(1)!.labels.filter((label) => label.startsWith('agent:'));
  expect(labels).toContain('agent:todo');
  expect(labels).not.toContain('agent:parked');
  expect(db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, 'j_1')).get()?.todoAt).toBe(NOW);
  qa.stop();
  sqlite.close();
});

it('parks a QA planner child that is not the first playable, even in the named QA game', async () => {
  const { sqlite, db, github, intake, restart } = plannerChild();
  intake.stop();
  db.update(schema.games).set({ test: true }).where(eq(schema.games.id, 'g_1')).run();
  const qa = restart(undefined, { qaFirstPlayableFile: namingG1() });

  expect(await qa.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  expect(github.issues.get(1)!.labels.filter((label) => label.startsWith('agent:'))).toEqual(['agent:parked']);
  qa.stop();
  sqlite.close();
});

function namingG1() {
  const file = join(mkdtempSync(join(tmpdir(), 'qa-first-playable-')), 'game');
  writeFileSync(file, 'g_1\n');
  return file;
}

it('parks every QA planner child when the QA file is missing', async () => {
  const { sqlite, db, github, intake, restart } = plannerChild();
  intake.stop();
  db.update(schema.games).set({ test: true }).where(eq(schema.games.id, 'g_1')).run();
  const child = db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  db.update(schema.jobs)
    .set({ plan: JSON.stringify({ ...JSON.parse(child.plan), _firstPlayable: true }) })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
  const qa = restart(undefined, { qaFirstPlayableFile: join(tmpdir(), 'qa-first-playable-missing', 'game') });

  expect(await qa.fileJob('j_1')).toEqual({ filed: true, issues: [1] });
  expect(github.issues.get(1)!.labels.filter((label) => label.startsWith('agent:'))).toEqual(['agent:parked']);
  qa.stop();
  sqlite.close();
});
