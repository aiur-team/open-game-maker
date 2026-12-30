import type { AiurClient } from '@ogm/aiur-client';
import { workFacts } from '@ogm/builder';
import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// #3661: aiur is switched off on purpose, so a planned game's Ticket tab and Build order read OGM's own record of the
// work: each ticket's job plan, and its state from the work runner. A QA maker's new game is the case that failed: its
// request (59) and finished planner (60) plan the game, and its one step (62) is parked and blocked by the open request.
// Another creator's game shares the repository, as every game of an instance does.
export const ids = {
  owner: 'u_36610000-0000-4000-8000-000000000001',
  other: 'u_36610000-0000-4000-8000-000000000002',
  game: 'g_36610000-0000-4000-8000-000000000001',
  dusk: 'g_36610000-0000-4000-8000-000000000002',
};
const AT = '2026-12-21T21:00:00.000Z';

export type Issue = {
  title: string;
  labels: string[];
  state?: 'closed';
  reason?: string;
  blockers?: number;
  pr?: { number: number; merged: boolean };
  landed?: { commit: string; branch: string; at: string };
};
export type Filed = {
  id: string;
  game?: string;
  kind: 'new_game' | 'feature';
  key: string | null;
  worker?: 'external';
  plan: object;
  issues: [string, number][];
};

export const ticket = (key: string, acceptanceCriteria: string[]) => ({
  key,
  skills: ['role:gameplay'],
  dependsOn: [],
  acceptanceCriteria,
});
export const REQUEST: Filed = {
  id: 'j_request',
  kind: 'new_game',
  key: null,
  plan: {
    title: 'Firefly Night',
    summary: 'A calm forest game.',
    scope: { included: ['A calm forest at night'], excluded: ['Combat'] },
    tickets: [ticket('whole-game', ['The whole game is playable'])],
  },
  issues: [
    ['new-game', 59],
    ['new-game-plan', 60],
  ],
};
export const STEP: Filed = {
  id: 'j_step',
  kind: 'feature',
  key: 'planner:j_request:first',
  plan: {
    title: 'First playable: light five fireflies',
    summary: 'For the worker: read docs/decisions.json before starting.',
    scope: { included: ['One forest clearing', 'Five fireflies to light'], excluded: ['A second level'] },
    // The API stores these beside a planner step's plan (`admitPlannerChild`).
    _plannerBase: { branch: 'aiur/60', sha: 'a'.repeat(40) },
    _firstPlayable: true,
    tickets: [ticket('build', ['All five fireflies light up', 'The game says when all are lit'])],
  },
  issues: [['build', 62]],
};
export const NEXT: Filed = { ...STEP, id: 'j_next', key: 'planner:j_request:next', issues: [['build', 63]] };
export const DUSK: Filed = {
  ...STEP,
  id: 'j_dusk',
  game: ids.dusk,
  key: 'planner:j_other:first',
  issues: [['build', 71]],
};
export const EDIT: Filed = {
  id: 'j_edit',
  kind: 'feature',
  key: 'edit:1',
  plan: {
    title: 'Make the fireflies brighter',
    summary: 'Make the fireflies brighter',
    scope: { included: ['Make the fireflies brighter'], excluded: [] },
    tickets: [ticket('edit', ['Make the fireflies brighter'])],
  },
  issues: [['edit', 64]],
};
export const FINISHED = {
  title: 'First playable',
  labels: ['game:firefly'],
  state: 'closed',
  reason: 'completed',
} as const;
export const LANDED = { landed: { commit: 'c'.repeat(40), branch: 'main', at: AT } };
export const ISSUES: Record<number, Issue> = {
  59: { title: 'Firefly Night', labels: ['request:new-game'] },
  60: { title: 'Plan firefly-night', labels: ['game:firefly', 'agent:queued'], state: 'closed', reason: 'completed' },
  62: { title: 'First playable: light five fireflies', labels: ['game:firefly', 'agent:parked'], blockers: 1 },
  63: { title: 'Add a pond', labels: ['game:firefly', 'agent:in-progress'] },
  64: { title: 'Make the fireflies brighter', labels: ['game:firefly', 'agent:in-progress'] },
  70: { title: 'Filed by hand', labels: ['game:firefly', 'agent:todo'] },
  71: { title: 'Another game', labels: ['game:dusk', 'agent:todo'] },
};

export async function setup(jobs: Filed[], issues = ISSUES) {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  installUsers(
    deps,
    [ids.owner, ids.other].map((userId) => ({
      kind: 'user' as const,
      userId,
      platformRole: 'none' as const,
      capability: 'creator' as const,
      email: `${userId}@example.test`,
    })),
  );
  for (const game of [
    { id: ids.game, ownerId: ids.owner, title: 'Firefly Night', slug: 'firefly' },
    { id: ids.dusk, ownerId: ids.other, title: 'Dusk', slug: 'dusk' },
  ])
    deps.db
      .insert(schema.games)
      .values({
        ...game,
        githubOwner: 'fixture',
        githubRepo: 'shared',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: AT,
      })
      .run();
  for (const job of jobs) {
    deps.db
      .insert(schema.jobs)
      .values({
        id: job.id,
        gameId: job.game ?? ids.game,
        branchId: 'main',
        creatorId: ids.owner,
        kind: job.kind,
        complexity: 2,
        state: 'queued',
        start: 'now',
        slot: 'edit',
        worker: job.worker,
        plan: JSON.stringify(job.plan),
        reservation: '{}',
        hardCapMicroUsd: 0,
        idempotencyKey: job.key,
        createdAt: AT,
        updatedAt: AT,
      })
      .run();
    for (const [key, issueNumber] of job.issues)
      deps.db
        .insert(schema.jobTickets)
        .values({ jobId: job.id, key, issueNumber, repo: 'fixture/shared', sig: 's' })
        .run();
  }
  const read = vi.fn(async ({ issue }: WorkRef) => {
    const view = issues[issue]!;
    const facts = workFacts(
      {
        state: view.state ?? 'open',
        stateReason: view.reason ?? null,
        labels: view.labels,
        updatedAt: AT,
        openBlockers: view.blockers ?? 0,
      },
      view.pr,
    );
    return { ...facts, ...(view.landed && { landed: view.landed }) };
  });
  deps.registry.workRunner = { read } as unknown as WorkRunner;
  const rows = Object.entries(issues).map(([number, issue]) => ({
    ticket: number,
    title: issue.title,
    labels: issue.labels,
    closedAt: issue.state ? AT : null,
    updatedAt: AT,
    outcome: issue.reason === 'completed' ? 'Completed' : 'Closed',
    url: `https://github.com/fixture/shared/issues/${number}`,
  }));
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets: rows.filter(({ closedAt }) => (closedAt ? 'closed' : 'open') === state),
  });
  // Like the real lookup, it answers with a closed ticket only when asked to.
  deps.registry.trackerTicket = async (_repo, id, options) =>
    rows.find(({ ticket, closedAt }) => ticket === id && (options?.includeClosed || !closedAt)) ?? null;
  // Off means no request reaches a daemon: a read that asked for a client would fail here.
  deps.aiurClientForGame = vi.fn(async (): Promise<AiurClient> => {
    throw new Error('aiur called');
  });
  const { app } = await makeApp(deps);
  const get = async (path: string, as = ids.owner, game = ids.game) => {
    const response = await app.request(`/api/v1/games/${game}${path}`, { headers: asUser(as) });
    return { status: response.status, body: await response.json() };
  };
  return { deps, get, read };
}
