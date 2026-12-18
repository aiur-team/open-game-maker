import { migrate, openDb, schema } from '@ogm/db';
import { skillPack } from '@ogm/game-repo-template';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createIntake } from '../../src/intake/file-job.js';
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
  const issues = { ...github.client, hasDesignLoopSkill: vi.fn(async () => true), blockBy };
  const runner = createGitHubWorkRunner({ issues, request: github.request });
  const intake = createIntake({
    db,
    ...workRunnerIntake(runner, issues, github.request, 'owner/game'),
    skillPack: skillPack(),
    failJob: () => undefined,
    now: () => new Date(NOW),
  });
  return { sqlite, db, github, runner, intake, blockBy };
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
    aiurRepo: 'owner/game',
    aiurIssueNumber: 1,
  });
  expect(await runner.read({ repo: 'owner/game', issue: 1 })).toMatchObject({ state: 'open' });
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
