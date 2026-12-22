import { describe, expect, it, vi } from 'vitest';
import { cleanupFailure } from '../src/qa-new-game-checks.js';
import { cleanupQaGame } from '../src/qa-new-game-cleanup.js';
import { closeQaPlanIssue } from '../src/qa-new-game-issues.js';
import type { QaGameReport } from '../src/qa-new-game-api.js';

const repo = 'example/games';
const sig = 'a'.repeat(64);
const child = { jobId: 'j_child', key: 'build', repo, issue: 43, todoAt: null, filedAt: 'now', sig };
const planner = { jobId: 'j_parent', key: 'new-game-plan', repo, issue: 42, sig };
const parent = { jobId: 'j_parent', key: 'new-game', repo, issue: 41, sig };
const report: QaGameReport = {
  game: {
    id: 'g_qa',
    slug: 'qa-game',
    path: 'games/qa-game',
    repoUrl: `https://github.com/${repo}`,
    repository: repo,
    test: true,
  },
  daemon: null,
  sessions: [],
  tickets: [parent, planner, child],
  jobs: [
    { id: 'j_parent', kind: 'new_game', state: 'done', releasedAt: 'now', repo, issue: 42 },
    {
      id: 'j_child',
      kind: 'feature',
      state: 'cancelled',
      releasedAt: 'now',
      repo,
      issue: 43,
      idempotencyKey: 'planner:j_parent:prototype',
      aiurRunId: null,
    },
  ],
};

describe('QA parked plan cleanup', () => {
  it('can clean the exact plan and children but rejects a worker or an unrelated feature', async () => {
    expect(cleanupFailure(report, repo)).toBeNull();
    expect(cleanupFailure({ ...report, tickets: [parent, planner, { ...child, todoAt: 'now' }] }, repo)).toMatch(
      /unexpected/,
    );
    for (const changes of [
      { idempotencyKey: 'edit:unrelated' },
      { idempotencyKey: 'planner:j_other:prototype' },
      { aiurRunId: 'run' },
    ]) {
      expect(cleanupFailure({ ...report, jobs: [report.jobs[0]!, { ...report.jobs[1]!, ...changes }] }, repo)).toMatch(
        /unexpected/,
      );
    }
    const services = {
      report: vi.fn(async () => report),
      checkOwnership: vi.fn(),
      readyToDelete: vi.fn(),
      cancel: vi.fn(),
      unitStopped: vi.fn(async () => true),
      checkTickets: vi.fn(),
      closeParent: vi.fn(),
      closeScopeIssue: vi.fn(),
      closePlanIssue: vi.fn(),
      closePlannerBranches: vi.fn(),
      closeCreationPull: vi.fn(),
      closeScopePulls: vi.fn(),
      noOpenIssues: vi.fn(),
      removeFolder: vi.fn(),
      deleteGame: vi.fn(),
      gameExists: vi.fn(async () => false),
      sleep: vi.fn(),
    };
    await cleanupQaGame('g_qa', repo, services);
    expect(services.closeParent).toHaveBeenCalledWith('j_parent', 'g_qa', 41);
    expect(services.closePlanIssue).toHaveBeenCalledWith('qa-game', 41, planner, true);
    expect(services.closePlanIssue).toHaveBeenCalledWith('qa-game', 41, child, false);
    expect(services.closeScopePulls).toHaveBeenCalledWith('games/qa-game', [], [42]);
    expect(services.deleteGame).toHaveBeenCalledWith(
      'g_qa',
      'games/qa-game',
      ['j_parent', 'j_child'],
      report.tickets,
      [],
    );
  });

  it('closes only a matching parked child and verifies closure', async () => {
    const issue = {
      number: 43,
      state: 'open',
      labels: ['agent:parked', 'ogm:planner-child', 'game:qa-game', 'feature:gm-j_child'].map((name) => ({ name })),
      body: `Refs #41\n\n<!-- gm-job:j_child gm-ticket:build gm-sig:${sig} -->`,
    };
    let closed = false;
    const request = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'PATCH') closed = true;
      return { ...issue, state: closed ? 'closed' : 'open' };
    });
    await closeQaPlanIssue(repo, 'qa-game', 41, child, false, request);
    expect(request).toHaveBeenCalledWith('PATCH', `/repos/${repo}/issues/43`, { state: 'closed' });
    const bad = vi.fn(async () => ({ ...issue, labels: [...issue.labels, { name: 'agent:todo' }] }));
    await expect(closeQaPlanIssue(repo, 'qa-game', 41, child, false, bad)).rejects.toThrow(/does not match/);
    expect(bad).toHaveBeenCalledTimes(1);
  });
});
