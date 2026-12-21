import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QaGameReport } from '../src/qa-new-game-api.js';
import { QA_TURNS } from '../src/qa-new-game-steps.js';
import { verifyNewGame } from '../src/qa-new-game-verify.js';

afterEach(() => vi.useRealTimers());

const repo = 'example/games';
const sig = 'a'.repeat(64);
function fixture() {
  const report: QaGameReport = {
    game: { id: 'g_123', slug: 'qa', path: 'games/qa', repoUrl: null, repository: repo, test: true },
    daemon: null,
    sessions: [],
    tickets: [
      { jobId: 'j_child', key: 'build', repo, issue: 8, filedAt: '2026-12-21T00:00:00Z', sig, todoAt: null },
      { jobId: 'j_123', key: 'new-game-plan', repo, issue: 9, sig },
    ],
    jobs: [
      { id: 'j_123', kind: 'new_game', state: 'done', releasedAt: null, repo, issue: 9, idempotencyKey: null },
      {
        id: 'j_child',
        kind: 'feature',
        state: 'queued',
        releasedAt: null,
        repo,
        issue: 8,
        idempotencyKey: 'planner:j_123:starter',
        aiurRunId: null,
        plannerRole: 'role:gameplay',
        complexity: 2,
      },
    ],
  };
  const labels = [
    'agent:parked',
    'game:qa',
    'ogm:planner-child',
    'priority:1',
    'slot:creator',
    'phase:mock',
    'model:low',
    'complexity:2',
    'feature:gm-j_child',
    'role:gameplay',
  ];
  const issue = {
    number: 8,
    state: 'open',
    labels: labels.map((name) => ({ name })),
    body: `Refs #7\n<!-- gm-job:j_child gm-ticket:build gm-sig:${sig} -->`,
  };
  const events: unknown[] = [{ event: 'labeled', label: { name: 'agent:parked' } }];
  const planner = {
    number: 9,
    state: 'closed',
    state_reason: 'completed',
    body: `<!-- gm-job:j_123 gm-ticket:new-game-plan gm-sig:${sig} -->`,
  };
  const request = vi.fn(async (_method: string, path: string) => {
    if (path.endsWith('/events?per_page=100')) return events;
    if (path.endsWith('/issues/9')) return planner;
    return [issue];
  });
  const api = {
    report: vi.fn(async () => report),
    context: vi.fn(async () => ({
      request: 'j_123',
      game: { id: 'g_123' },
      parent: { repo, number: 7 },
      messages: QA_TURNS.map((text) => ({ actor: 'creator', text })),
    })),
  };
  const parent = {
    number: 7,
    repo,
    title: 'QA',
    labels: ['request:new-game'],
    body: '## Creation choices\nBrief: QA game\n- Game: g_123\n- Private context reference: j_123\n## Build Order\n- #8',
  };
  const parents = vi.fn(async () => [parent]);
  const still = vi.fn(async () => undefined);
  const page = { locator: vi.fn(() => ({ getByRole: vi.fn(() => ({ waitFor: vi.fn() })) })) } as never;
  return {
    report,
    planner,
    issue,
    labels,
    events,
    request,
    parents,
    parent,
    still,
    verify: (finishedAt = Date.now()) =>
      verifyNewGame(page, 'g_123', 'j_123', repo, api, parents, request, finishedAt, still),
  };
}

describe('New Game verification', () => {
  it('stops at the filed parked plan and records the verified child receipt', async () => {
    const f = fixture();
    const result = await f.verify();
    expect(result).toMatchObject({
      parentIssue: 7,
      plannerIssue: 9,
      dispatchHistoryClear: true,
      tickets: [{ issue: 8, labels: f.labels, todoAt: null }],
    });
    expect(f.still).toHaveBeenCalledExactlyOnceWith('parked-plan-library');
    expect(f.request).toHaveBeenCalledWith('GET', `/repos/${repo}/issues/8/events?per_page=100`);
  });

  it('rejects a missing parked label, dispatch checkpoint, or historical dispatch even after re-parking', async () => {
    const f = fixture();
    f.issue.labels = f.issue.labels.filter(({ name }) => name !== 'agent:parked');
    await expect(f.verify()).rejects.toThrow('correctly labelled');
    f.issue.labels.push({ name: 'agent:parked' });
    f.issue.labels = f.issue.labels.map((label) => (label.name === 'role:gameplay' ? { name: 'role:ui' } : label));
    await expect(f.verify()).rejects.toThrow('correctly labelled');
    f.issue.labels = f.issue.labels.map((label) => (label.name === 'role:ui' ? { name: 'role:gameplay' } : label));
    f.report.tickets[0]!.todoAt = '2026-12-21T00:00:01Z';
    await expect(f.verify()).rejects.toThrow('dispatch checkpoint');
    f.report.tickets[0]!.todoAt = null;
    f.events.push({ event: 'labeled', label: { name: 'agent:in-progress' } });
    await expect(f.verify()).rejects.toThrow('previously received a dispatch label');
  });

  it('waits for filing and rejects an unfiled plan at the deadline', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.report.jobs[0]!.state = 'filed';
    f.report.tickets[0]!.filedAt = null;
    const result = expect(f.verify(Date.now() - 599_000)).rejects.toThrow('not filed as parked');
    await vi.advanceTimersByTimeAsync(1_000);
    await result;
    expect(f.still).not.toHaveBeenCalled();
  });

  it('does not pass an incomplete planning worker or mismatched completed Build Order', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.report.jobs[0]!.state = 'filed';
    const pending = expect(f.verify(Date.now() - 599_000)).rejects.toThrow('not filed as parked');
    await vi.advanceTimersByTimeAsync(1_000);
    await pending;
    f.report.jobs[0]!.state = 'done';
    f.parent.body += '\n- #9';
    await expect(f.verify()).rejects.toThrow('Build Order does not match');
  });

  it('rejects a planner whose issue was not closed as completed', async () => {
    const f = fixture();
    f.planner.state_reason = 'not_planned';
    await expect(f.verify()).rejects.toThrow('not closed as completed');
  });

  it('fails if the new game parent exposes raw chat', async () => {
    const f = fixture();
    f.parent.body += `\n${QA_TURNS[0]}`;
    await expect(f.verify()).rejects.toThrow('raw chat');
  });
});
