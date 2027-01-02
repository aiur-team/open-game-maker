import type { AiurClient } from '@ogm/aiur-client';
import { workFacts } from '@ogm/builder';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { vi } from 'vitest';

import type { TrackerTicket } from '../../src/worker-progress/tracker.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// #3434: with aiur off, the game menu's Tasks, Completed and ticket detail read the work runner (#3428), scoped to
// the game by worker-progress/scope.ts, never aiur. A shared repository holds several games' tickets.
export const ids = {
  owner: 'u_34340000-0000-4000-8000-000000000001',
  game: 'g_34340000-0000-4000-8000-000000000001',
};
export const AT = '2026-12-19T00:00:00.000Z';
const unreachable = new Proxy({} as AiurClient, {
  get: (_target, name) => () => {
    throw new Error(`aiur called: ${String(name)}`);
  },
});

export type Issue = {
  title: string;
  labels: string[];
  state?: 'open' | 'closed';
  reason?: string;
  blockers?: number;
  pr?: { number: number; merged: boolean };
  closedAt?: string;
};

// The fake runner reads through the real label mapping (workFacts), so the board follows the runner's wire states.
function fakeRunner(issues: Record<number, Issue>) {
  const read = vi.fn(async (ref: WorkRef): Promise<WorkFacts> => {
    const issue = issues[ref.issue];
    if (!issue) throw new Error(`no issue ${ref.issue}`);
    const view = {
      state: issue.state ?? 'open',
      stateReason: issue.reason ?? null,
      labels: issue.labels,
      updatedAt: AT,
      openBlockers: issue.blockers ?? 0,
    };
    return workFacts(view, issue.pr);
  });
  const message = vi.fn(async (ref: WorkRef, _text: string, key: string) => ({
    ref,
    key,
    generation: 1,
    applied: true,
    at: AT,
  }));
  return { read, message, file: vi.fn(), start: vi.fn(), cancel: vi.fn() } as unknown as WorkRunner & {
    read: typeof read;
    message: typeof message;
  };
}

export const snapshot = (issues: Record<number, Issue>, state: 'open' | 'closed'): TrackerTicket[] =>
  Object.entries(issues)
    .filter(([, issue]) => (issue.state ?? 'open') === state)
    .map(([number, issue]) => ({
      ticket: number,
      title: issue.title,
      labels: issue.labels,
      closedAt: issue.closedAt ?? null,
      updatedAt: AT,
      outcome: issue.reason === 'not_planned' ? 'Cancelled' : issue.reason === 'completed' ? 'Completed' : 'Closed',
      url: `https://github.com/fixture/shared/issues/${number}`,
    }));

export async function setup(issues: Record<number, Issue>, aiurEnabled = false) {
  const deps = makeDeps();
  deps.config.aiurEnabled = aiurEnabled;
  installUsers(deps, [
    { kind: 'user', userId: ids.owner, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
  ]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.owner,
      title: 'Blobs',
      slug: 'blobs',
      githubOwner: 'fixture',
      githubRepo: 'shared',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: AT,
    })
    .run();
  // The game was renamed from blobs-old: tickets under its old slug are still its own.
  deps.db.insert(schema.gameSlugs).values({ slug: 'blobs-old', gameId: ids.game, createdAt: AT }).run();
  // Ticket 3 carries no game label: it is this game's because one of its jobs filed it.
  deps.db
    .insert(schema.jobs)
    .values({
      id: 'j_3434',
      gameId: ids.game,
      branchId: 'main',
      creatorId: ids.owner,
      kind: 'feature',
      complexity: 1,
      state: 'running',
      start: 'now',
      slot: 'edit',
      plan: '{}',
      reservation: '{}',
      hardCapMicroUsd: 0,
      aiurRepo: 'fixture/shared',
      aiurIssueNumber: 3,
      createdAt: AT,
      updatedAt: AT,
    })
    .run();
  const runner = fakeRunner(issues);
  deps.registry.workRunner = runner;
  deps.registry.trackerTickets = async (_repo, state) => ({ stale: false, tickets: snapshot(issues, state) });
  deps.registry.trackerTicket = async () => null;
  deps.registry.ticketConversation = async () => [];
  deps.aiurClientForGame = vi.fn(async () => unreachable);
  const { app } = await makeApp(deps);
  const get = async (path: string) => {
    const response = await app.request(`/api/v1/games/${ids.game}${path}`, { headers: asUser(ids.owner) });
    return { status: response.status, body: await response.json() };
  };
  return { deps, app, runner, get };
}
