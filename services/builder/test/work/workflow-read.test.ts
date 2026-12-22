import type { WorkWorkflow } from '@ogm/contracts';
import { migrate, openDb } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { createWorkEventLog } from '../../src/work/events.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { fakeGitHub } from './fake-github.js';

const ref = { repo: 'owner/game', issue: 12 };

describe('GitHub runner workflow and timeline reads', () => {
  it('passes through the actual workflow instance for the requested repository and issue when supplied', async () => {
    const github = fakeGitHub();
    const plain = createGitHubWorkRunner({ issues: github.client, request: github.request });
    const filed = await plain.file({
      repo: ref.repo,
      title: 'Request',
      body: 'A mock round',
      labels: ['phase:mock', 'agent:human-review'],
      key: 'job-1',
    });
    expect(await plain.read(filed)).toMatchObject({ state: 'in_progress' });
    // A phase alone never supplies a workflow definition or gate attempt.
    expect(plain.workflow).toBeUndefined();
    const actual: WorkWorkflow = {
      ref,
      title: 'Request',
      interpretation: null,
      stages: [
        { id: 'mock', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 2 },
        {
          id: 'mock-review',
          lane: 'request',
          needs: ['mock'],
          kind: 'gate',
          status: 'waiting',
          round: 2,
          review: { id: 'card-42', verdict: null },
        },
      ],
      etaSeconds: 600,
    };
    const workflow = vi.fn().mockResolvedValueOnce(actual).mockResolvedValueOnce(null);
    const runner = createGitHubWorkRunner({ issues: github.client, request: github.request, workflow });
    expect(await runner.workflow!(ref)).toEqual(actual);
    const other = { repo: 'owner/other', issue: ref.issue };
    expect(await runner.workflow!(other)).toBeNull();
    expect(workflow.mock.calls).toEqual([[ref], [other]]);
  });

  it('returns only scoped lifecycle events in insertion order, without private event details', async () => {
    const github = fakeGitHub();
    const { db, sqlite } = openDb(':memory:');
    migrate({ sqlite });
    const at = '2026-12-18T10:00:00.000Z';
    const events = createWorkEventLog(db, () => new Date(at));
    const runner = createGitHubWorkRunner({ issues: github.client, request: github.request, events });
    events.record(ref, 'ticket.filed', { private: 'private request' });
    events.record({ repo: 'owner/other', issue: ref.issue }, 'ticket.closed');
    events.record(ref, 'message.posted', { text: 'secret message' });
    events.record({ repo: ref.repo, issue: ref.issue + 1 }, 'ticket.closed');
    events.record(ref, 'ticket.queued');
    events.record(ref, 'ticket.started');
    events.record(ref, 'ticket.cancel_requested', { reason: 'private reason' });

    expect(await runner.timeline!({ ...ref, repo: ref.repo.toUpperCase() })).toEqual([
      { at, kind: 'ticket.filed', label: 'Request filed', quote: null },
      { at, kind: 'ticket.queued', label: 'Queued', quote: null },
      { at, kind: 'ticket.started', label: 'Started work', quote: null },
      { at, kind: 'ticket.cancel_requested', label: 'Cancellation requested', quote: null },
    ]);
    expect(await runner.timeline!({ ...ref, issue: 100 })).toEqual([]);
    sqlite.close();
  });
});
