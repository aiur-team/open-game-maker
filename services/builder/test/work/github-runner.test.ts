import { migrate, openDb, schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { createWorkEventLog } from '../../src/work/events.js';
import { OutcomeUnknownError } from '../../src/github/issues.js';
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
  return { github, runner, history, events };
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

  // OGM-PROBES: the create succeeded, its acknowledgment was lost, and the retry filed a second issue with the marker.
  it('recovers a create whose acknowledgment was lost by marker instead of posting again', async () => {
    const { github, runner } = setup();
    github.loseCreateAcks(1);

    expect(await runner.file({ ...filing, key: 'job-1' })).toEqual({ repo, issue: 1 });
    expect(github.calls.filter((call) => call === 'POST /repos/{owner}/{repo}/issues')).toHaveLength(1);

    github.edit(1, (issue) => {
      issue.state = 'closed';
    });
    expect(await runner.file({ ...filing, key: 'job-1' })).toEqual({ repo, issue: 1 });
    expect(github.issues.size).toBe(1);
  });

  it('queues once per key with a lookup receipt, and leaves a ticket the launcher already took alone', async () => {
    const { github, runner, history } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });

    const first = await runner.start(ref, 'start-1');
    const writes = github.calls.length;
    expect(await runner.start(ref, 'start-1')).toEqual(first);
    expect(github.calls.length).toBe(writes);
    expect(first).toMatchObject({ ref, key: 'start-1', generation: 1, applied: true });
    expect(github.issues.get(ref.issue)!.labels).toEqual(['game:blobs', 'source:app', 'agent:todo', 'agent:queued']);

    github.edit(ref.issue, (issue) => {
      issue.labels = ['game:blobs', 'source:app', 'agent:in-progress'];
    });
    expect(await runner.start(ref, 'start-2')).toMatchObject({ applied: false });
    expect(github.issues.get(ref.issue)!.labels).toEqual(['game:blobs', 'source:app', 'agent:in-progress']);
    expect(history()).toEqual(['1 ticket.filed', '1 ticket.queued']);
  });

  it('binds a start key to its generation: a reopened ticket needs a new key, and a closed one is never queued', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    await runner.start(ref, 'start-1');
    github.edit(ref.issue, (issue) => {
      issue.state = 'closed';
      issue.labels = ['source:app'];
    });
    expect(await runner.start(ref, 'start-2')).toMatchObject({ applied: false, generation: 1 });

    github.reopen(ref.issue);
    expect(await runner.start(ref, 'start-1')).toMatchObject({ generation: 1 });
    expect(github.issues.get(ref.issue)!.labels).toEqual(['source:app']);
    expect(await runner.start(ref, 'start-3')).toMatchObject({ generation: 2, applied: true });
    expect(github.issues.get(ref.issue)!.labels).toEqual(['source:app', 'agent:todo', 'agent:queued']);
  });
});

describe('GitHub work runner create failures', () => {
  it('stops on a refusal GitHub answered, and retries a create that never landed on the next call', async () => {
    const { github, runner } = setup();
    github.failCreates(422, 502);

    await expect(runner.file({ ...filing, key: 'job-1' })).rejects.toMatchObject({ status: 422 });
    await expect(runner.file({ ...filing, key: 'job-1' })).rejects.toThrow(OutcomeUnknownError);
    expect(github.calls.filter((call) => call === 'POST /repos/{owner}/{repo}/issues')).toHaveLength(2);
    expect(github.issues.size).toBe(0);

    // Nothing carries the marker, so a later attempt files the one issue.
    expect(await runner.file({ ...filing, key: 'job-1' })).toEqual({ repo, issue: 1 });
    expect(github.issues.size).toBe(1);
  });
});

describe('GitHub work runner messages and cancel', () => {
  // OGM-PROBES: no raw private chat, voice or review text in GitHub; it stays in OGM behind an opaque key.
  it('posts one opaque pointer per message key and keeps the text in OGM', async () => {
    const { github, runner, events } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });

    await runner.message(ref, 'Make it blue too.', 'turn-7');
    await runner.message(ref, 'Make it blue too.', 'turn-7');
    await runner.message(ref, 'And a little faster.', 'turn-8');

    const comments = github.issues.get(ref.issue)!.comments;
    expect(comments).toHaveLength(2);
    expect(comments.join('\n')).not.toContain('blue');
    expect(comments[0]).toContain('<!-- ogm-msg:turn-7 -->');
    expect(events.list(ref, 'message.posted').map(({ detail }) => [detail.key, detail.text])).toEqual([
      ['turn-7', 'Make it blue too.'],
      ['turn-8', 'And a little faster.'],
    ]);
  });

  it('cancels by closing as not planned with agent:cancelled, once per key', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    await runner.start(ref, 'start-1');

    const first = await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1');
    expect(await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1')).toEqual(first);
    expect(await runner.cancel(ref, 'The creator stopped this change.', 'cancel-2')).toMatchObject({ applied: false });

    const issue = github.issues.get(ref.issue)!;
    expect(first).toMatchObject({ applied: true, generation: 1 });
    expect(issue.state).toBe('closed');
    expect(issue.state_reason).toBe('not_planned');
    expect(issue.labels).toEqual(['game:blobs', 'source:app', 'agent:cancelled']);
    expect(issue.comments).toHaveLength(1);
    expect(await runner.read(ref)).toMatchObject({ state: 'closed', outcome: 'cancelled' });
  });

  // OGM-PROBES: the poller had not yet seen the merge when the creator pressed cancel.
  it('never re-closes a ticket that already closed as delivered', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    github.edit(ref.issue, (issue) => {
      issue.state = 'closed';
      issue.state_reason = 'completed';
    });

    expect(await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1')).toMatchObject({ applied: false });
    const issue = github.issues.get(ref.issue)!;
    expect(issue.state_reason).toBe('completed');
    expect(issue.labels).not.toContain('agent:cancelled');
    expect(issue.comments).toHaveLength(0);
  });

  // #3667: the worker kept going after Stop. Stopped before the close, the launcher could start the ticket again.
  it('stops the worker once the ticket is closed, and only for a ticket it cancelled', async () => {
    const github = fakeGitHub();
    const stopped: { issue: number; state: string }[] = [];
    const runner = createGitHubWorkRunner({
      issues: github.client,
      request: github.request,
      stopWorker: async ({ issue }) => void stopped.push({ issue, state: github.issues.get(issue)!.state }),
    });
    const ref = await runner.file({ ...filing, key: 'job-1' });
    const merged = await runner.file({ ...filing, key: 'job-2' });
    github.edit(merged.issue, (issue) => {
      issue.state = 'closed';
      issue.state_reason = 'completed';
    });

    await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1');
    await runner.cancel(merged, 'The creator stopped this change.', 'cancel-2');
    expect(stopped).toEqual([{ issue: ref.issue, state: 'closed' }]);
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
    await runner.start(ref, 'start-1');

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
    expect(await runner.read(ref)).toMatchObject({
      state: 'closed',
      outcome: 'delivered',
      // The merge time is what a later release must follow before the job counts as played (#3432).
      pr: { number: 41, merged: true, mergedAt: '2026-12-18T00:00:00Z' },
    });
    expect(history()).toEqual(['1 ticket.filed', '1 ticket.queued', '1 ticket.started', '1 ticket.closed']);
  });

  // #3763: a ticket nobody read until the next day said it closed when the app was opened.
  it('dates a ticket first read after it closed by when GitHub closed it', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    github.edit(ref.issue, (issue) => {
      issue.state = 'closed';
      issue.state_reason = 'completed';
      issue.closed_at = '2026-12-17T14:40:00Z';
    });
    await runner.read(ref);

    expect((await runner.timeline!(ref)).map(({ label, at }) => [label, at])).toEqual([
      ['Closed', '2026-12-17T14:40:00.000Z'],
      ['Request filed', '2026-12-18T12:00:00.000Z'],
    ]);
  });

  it('lists a cancel before the close it caused, though GitHub closed the ticket first', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1');
    github.edit(ref.issue, (issue) => {
      issue.closed_at = '2026-12-18T11:59:59Z';
    });
    await runner.read(ref);

    expect((await runner.timeline!(ref)).map(({ label }) => label)).toEqual([
      'Request filed',
      'Cancellation requested',
      'Closed',
    ]);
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

// A closed and reopened ticket is a new round of work; an answer from the round before must not pass for the new one.
describe('which opening of a ticket a read is about', () => {
  const close = (issue: { state: 'open' | 'closed' }) => {
    issue.state = 'closed';
  };
  const timelineReads = (calls: string[]) => calls.filter((call) => call.endsWith('/timeline')).length;

  it('is another after each reopening, and the same through every other change', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    const generation = async () => (await runner.read(ref)).generation;
    expect(await generation()).toBe(1);
    // GitHub names a reopened ticket, so one that waits in the queue costs no second request.
    expect(timelineReads(github.calls)).toBe(0);

    github.edit(ref.issue, (issue) => {
      issue.title = 'A better title';
      issue.labels.push('agent:in-progress');
      issue.comments.push('A comment');
    });
    expect(await generation()).toBe(1);
    github.edit(ref.issue, close);
    expect(await generation()).toBe(1);

    github.reopen(ref.issue);
    github.edit(ref.issue, (issue) => {
      issue.labels = ['agent:todo', 'agent:queued'];
    });
    expect(await generation()).toBe(2);
    github.edit(ref.issue, close);
    github.reopen(ref.issue);
    expect(await generation()).toBe(3);
  });

  it('is not said when the ticket was reopened between the two reads, and is asked again', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    github.edit(ref.issue, close);
    const { timeline } = github.issues.get(ref.issue)!;
    timeline.push({ event: 'reopened' });
    const late = await runner.read(ref);
    expect(late.state).toBe('closed');
    expect(late).not.toHaveProperty('generation');
    timeline.pop();
    expect(await runner.read(ref)).toMatchObject({ state: 'closed', generation: 1 });
  });

  it('is not said, and not asked again, for a timeline too long to read to its end', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    github.edit(ref.issue, close);
    const full = Array.from({ length: 100 }, () => ({ event: 'labeled' }));
    const long = createGitHubWorkRunner({
      issues: github.client,
      request: async (route, parameters) => {
        const answer = await github.request(route, parameters);
        return route.endsWith('/timeline') ? { ...answer, data: full } : answer;
      },
    });
    expect(await long.read(ref)).not.toHaveProperty('generation');
    const before = timelineReads(github.calls);
    await long.read(ref);
    expect(timelineReads(github.calls)).toBe(before);
  });

  it('still reads a reopened ticket that waits when its timeline does not answer', async () => {
    const { github, runner } = setup();
    const ref = await runner.file({ ...filing, key: 'job-1' });
    github.edit(ref.issue, close);
    github.reopen(ref.issue);
    const failing = createGitHubWorkRunner({
      issues: github.client,
      request: async (route, parameters) => {
        if (route.endsWith('/timeline')) throw new Error('no answer');
        return github.request(route, parameters);
      },
    });
    const facts = await failing.read(ref);
    expect(facts.state).toBe('open');
    expect(facts).not.toHaveProperty('generation');
  });
});

describe('work runner intake seam', () => {
  it('turns intake marking agent:todo into a full start and needs no aiur daemon', async () => {
    const { github, runner } = setup();
    const seam = workRunnerIntake(runner, github.client, github.request, 'Owner/Game');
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
    // A game in a repository the launcher never reads is refused at intake instead of waiting forever.
    expect(await seam.fleet.ensureDaemon({ slug: 'solo', repo: 'owner/solo' }, 'feature')).toMatchObject({
      status: 'stopped',
    });
    await expect((await seam.aiurForGame('blobs')).setSpendCap('1', '1.00')).resolves.toBeUndefined();
  });
});

describe('GitHub work runner and the host launcher', () => {
  // #3313: an edit waited up to ten minutes for the launcher's next tick. A wake before GitHub has the labels or the
  // message would find nothing to start.
  it('wakes the launcher once a ticket is queued or gets a message, and never for a repeat', async () => {
    const github = fakeGitHub();
    const { db, sqlite } = openDb(':memory:');
    migrate({ sqlite });
    const events = createWorkEventLog(db);
    const seen: { labels: string[]; comments: number; recorded: number }[] = [];
    const runner = createGitHubWorkRunner({
      issues: github.client,
      request: github.request,
      events,
      wakeWorker: async () => {
        const { labels, comments } = github.issues.get(1)!;
        const recorded = events.list({ repo, issue: 1 }, 'message.posted').length;
        seen.push({ labels: [...labels], comments: comments.length, recorded });
      },
    });
    const ref = await runner.file({ ...filing, key: 'job-1' });
    expect(seen).toEqual([]);
    const queued = ['game:blobs', 'source:app', 'agent:todo', 'agent:queued'];
    await runner.start(ref, 'start-1');
    await runner.start(ref, 'start-1');
    expect(seen).toEqual([{ labels: queued, comments: 0, recorded: 0 }]);
    await runner.message(ref, 'Make it higher still.', 'round-1');
    await runner.message(ref, 'Make it higher still.', 'round-1');
    expect(seen.slice(1)).toEqual([{ labels: queued, comments: 1, recorded: 1 }]);

    github.edit(ref.issue, (issue) => {
      issue.labels = ['source:app', 'agent:in-progress'];
    });
    await runner.start(ref, 'start-2');
    expect(seen).toHaveLength(2);
  });

  // The poller sees a start up to a minute late, so the turnaround clock needs the launcher's own time (#3313).
  it("records the launcher's start time for the run that followed the latest queueing", async () => {
    const { github, events } = setup();
    const asked: (string | undefined)[] = [];
    const runner = createGitHubWorkRunner({
      issues: github.client,
      request: github.request,
      events,
      workerStartedAt: async (_, since) => (asked.push(since), '2026-12-18T12:00:20.000Z'),
    });
    const ref = await runner.file({ ...filing, key: 'job-1' });
    await runner.start(ref, 'start-1');
    await runner.read(ref);
    expect(asked).toEqual([]);
    for (const label of ['agent:in-progress', 'agent:ci-wait']) {
      github.edit(ref.issue, (issue) => {
        issue.labels = ['source:app', label];
      });
      // Two readers at once (the poller and a task page) still record one start.
      await Promise.all([runner.read(ref), runner.read(ref)]);
    }
    expect(new Set(asked)).toEqual(new Set(['2026-12-18T12:00:00.000Z']));
    expect(events.list(ref, 'ticket.started').map(({ detail }) => detail)).toEqual([
      { launchedAt: '2026-12-18T12:00:20.000Z' },
    ]);
  });
});
