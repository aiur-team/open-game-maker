import { migrate, openDb, schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { createWorkEventLog } from '../../src/work/events.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { workRunnerIntake } from '../../src/work/intake.js';
import { fakeGitHub } from './fake-github.js';

const repo = 'owner/game';

function setup() {
  const github = fakeGitHub();
  const { db, sqlite } = openDb(':memory:');
  migrate({ sqlite });
  const events = createWorkEventLog(db, () => new Date('2026-12-18T12:00:00Z'));
  const runner = createGitHubWorkRunner({ issues: github.client, request: github.request, events });
  const history = () =>
    db
      .select({ issue: schema.workEvents.issue, kind: schema.workEvents.kind })
      .from(schema.workEvents)
      .all()
      .map(({ issue, kind }) => `${issue} ${kind}`);
  return { github, runner, history };
}

const filing = { repo, title: 'Make the jump higher', body: 'The creator asked for it.', labels: ['game:blobs'] };

// A retried API request, a restarted intake sweep or a double-tapped button must never file, queue or say twice.
describe('GitHub work runner idempotency', () => {
  it('files one issue per key, even when the first call is repeated', async () => {
    const { github, runner, history } = setup();

    const first = await runner.file({ ...filing, key: 'job-1' });
    const again = await runner.file({ ...filing, key: 'job-1' });
    const other = await runner.file({ ...filing, key: 'job-2' });

    expect(again).toEqual(first);
    expect(other.issue).not.toBe(first.issue);
    expect(github.issues.size).toBe(2);
    expect(github.issues.get(first.issue)!.labels).toEqual(['game:blobs', 'source:app']);
    expect(history()).toEqual(['1 ticket.filed', '2 ticket.filed']);
  });

  it('queues once and leaves a ticket the launcher already took alone', async () => {
    const { github, runner, history } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });

    await runner.start(ref);
    await runner.start(ref);
    expect(github.issues.get(ref.issue)!.labels).toEqual(['game:blobs', 'source:app', 'agent:todo', 'agent:queued']);

    github.edit(ref.issue, (issue) => {
      issue.labels = ['game:blobs', 'source:app', 'agent:in-progress'];
    });
    await runner.start(ref);
    expect(github.issues.get(ref.issue)!.labels).toEqual(['game:blobs', 'source:app', 'agent:in-progress']);
    expect(history()).toEqual(['1 ticket.filed', '1 ticket.queued']);
  });

  it('posts one comment per message key, marked for the launcher to find', async () => {
    const { github, runner, history } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });

    await runner.message(ref, 'Make it blue too.', 'turn-7');
    await runner.message(ref, 'Make it blue too.', 'turn-7');
    await runner.message(ref, 'And a little faster.', 'turn-8');

    expect(github.issues.get(ref.issue)!.comments).toEqual([
      'Make it blue too.\n\n<!-- ogm-msg:turn-7 -->',
      'And a little faster.\n\n<!-- ogm-msg:turn-8 -->',
    ]);
    expect(history()).toEqual(['1 ticket.filed', '1 message.posted', '1 message.posted']);
  });

  it('cancels by closing as not planned with agent:cancelled, once', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    await runner.start(ref);

    await runner.cancel(ref, 'The creator stopped this change.');
    await runner.cancel(ref, 'The creator stopped this change.');

    const issue = github.issues.get(ref.issue)!;
    expect(issue.state).toBe('closed');
    expect(issue.state_reason).toBe('not_planned');
    expect(issue.labels).toEqual(['game:blobs', 'source:app', 'agent:cancelled']);
    expect(issue.comments).toHaveLength(1);
    expect(await runner.read(ref)).toMatchObject({ state: 'closed', outcome: 'cancelled' });
  });

  it('refuses keys that could break out of the HTML comment marker', async () => {
    const { runner } = setup();
    await expect(runner.file({ ...filing, key: 'x --> <b>' })).rejects.toThrow('Invalid work key');
  });
});

describe('GitHub work runner read', () => {
  it('follows a ticket from queued through a worker to a merged PR, recording each transition once', async () => {
    const { github, runner, history } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    await runner.start(ref);

    expect(await runner.read(ref)).toMatchObject({ state: 'open', held: false, blocked: false });

    github.edit(ref.issue, (issue) => {
      issue.labels = ['source:app', 'agent:in-progress'];
    });
    expect(await runner.read(ref)).toMatchObject({ state: 'in_progress' });
    github.linkPr(ref.issue, 40, false);
    github.edit(ref.issue, (issue) => {
      issue.labels = ['source:app', 'agent:ci-wait'];
    });
    expect(await runner.read(ref)).toMatchObject({ state: 'in_progress', pr: { number: 40, merged: false } });

    github.linkPr(ref.issue, 41, true);
    github.edit(ref.issue, (issue) => {
      issue.state = 'closed';
      issue.state_reason = 'completed';
    });
    expect(await runner.read(ref)).toMatchObject({ state: 'closed', outcome: 'delivered', pr: { number: 41 } });
    expect(history()).toEqual(['1 ticket.filed', '1 ticket.queued', '1 ticket.started', '1 ticket.closed']);
  });

  it('answers an unchanged issue from its ETag without a timeline read', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    github.edit(ref.issue, (issue) => {
      issue.labels.push('agent:in-progress');
    });
    const first = await runner.read(ref);
    const before = github.calls.length;

    expect(await runner.read(ref)).toEqual(first);
    expect(github.calls.slice(before)).toEqual(['GET /repos/{owner}/{repo}/issues/{issue_number}']);
  });

  it('maps a closed unmerged ticket and an errored one to their outcomes', async () => {
    const { github, runner } = setup();
    const stopped = await runner.file({ ...filing, key: 'job-1' });
    github.linkPr(stopped.issue, 50, false);
    github.edit(stopped.issue, (issue) => {
      issue.state = 'closed';
      issue.state_reason = 'not_planned';
    });
    const broken = await runner.file({ ...filing, key: 'job-2' });
    github.edit(broken.issue, (issue) => {
      issue.labels.push('agent:error');
      issue.state = 'closed';
      issue.state_reason = 'completed';
    });

    expect(await runner.read(stopped)).toMatchObject({ outcome: 'cancelled', pr: { number: 50, merged: false } });
    expect(await runner.read(broken)).toMatchObject({ outcome: 'failed' });
  });
});

describe('work runner intake seam', () => {
  it('turns intake marking agent:todo into a full start and needs no aiur daemon', async () => {
    const { github, runner } = setup();
    const seam = workRunnerIntake(runner, github.client);
    const ref = await runner.file({ ...filing, key: 'job-1' });

    await seam.issues.addLabels(repo, ref.issue, ['slot:creator', 'agent:todo']);

    expect(github.issues.get(ref.issue)!.labels).toEqual([
      'game:blobs',
      'source:app',
      'slot:creator',
      'agent:todo',
      'agent:queued',
    ]);
    const daemon = await seam.fleet.ensureDaemon({ slug: 'blobs', repo }, 'feature');
    expect(daemon).toMatchObject({ status: 'running', daemon: { slug: 'blobs' }, labelPrefix: 'agent' });
    await expect((await seam.aiurForGame('blobs')).setSpendCap('1', '1.00')).resolves.toBeUndefined();
  });
});
