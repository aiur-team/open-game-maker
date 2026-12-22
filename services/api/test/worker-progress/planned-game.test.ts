import type { AiurClient } from '@ogm/aiur-client';
import { workFacts } from '@ogm/builder';
import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { parseBuildOrder } from '../../../../apps/web/vendor/aiur-build-order/src/index.js';
import { QA_TICKET, writeQaState } from '../../src/qa/state.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// #3661: aiur is switched off on purpose, so a planned game's Ticket tab and Build order read OGM's own record of the
// work: each ticket's job plan, and its state from the work runner. A QA maker's new game is the case that failed: its
// request (59) and finished planner (60) plan the game, and its one step (62) is parked and blocked by the open request.
// Another creator's game shares the repository, as every game of an instance does.
const ids = {
  owner: 'u_36610000-0000-4000-8000-000000000001',
  other: 'u_36610000-0000-4000-8000-000000000002',
  game: 'g_36610000-0000-4000-8000-000000000001',
  dusk: 'g_36610000-0000-4000-8000-000000000002',
};
const AT = '2026-12-21T21:00:00.000Z';

type Issue = { title: string; labels: string[]; state?: 'closed'; reason?: string; blockers?: number };
type Filed = {
  id: string;
  game?: string;
  kind: 'new_game' | 'feature';
  key: string | null;
  plan: object;
  issues: [string, number][];
};

const ticket = (key: string, acceptanceCriteria: string[]) => ({
  key,
  skills: ['role:gameplay'],
  dependsOn: [],
  acceptanceCriteria,
});
const REQUEST: Filed = {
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
const STEP: Filed = {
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
const NEXT: Filed = { ...STEP, id: 'j_next', key: 'planner:j_request:next', issues: [['build', 63]] };
const DUSK: Filed = { ...STEP, id: 'j_dusk', game: ids.dusk, key: 'planner:j_other:first', issues: [['build', 71]] };
const EDIT: Filed = {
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
const ISSUES: Record<number, Issue> = {
  59: { title: 'Firefly Night', labels: ['request:new-game'] },
  60: { title: 'Plan firefly-night', labels: ['game:firefly', 'agent:queued'], state: 'closed', reason: 'completed' },
  62: { title: 'First playable: light five fireflies', labels: ['game:firefly', 'agent:parked'], blockers: 1 },
  63: { title: 'Add a pond', labels: ['game:firefly', 'agent:in-progress'] },
  64: { title: 'Make the fireflies brighter', labels: ['game:firefly', 'agent:in-progress'] },
  70: { title: 'Filed by hand', labels: ['game:firefly', 'agent:todo'] },
  71: { title: 'Another game', labels: ['game:dusk', 'agent:todo'] },
};

async function setup(jobs: Filed[], issues = ISSUES) {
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
    return workFacts({
      state: view.state ?? 'open',
      stateReason: view.reason ?? null,
      labels: view.labels,
      updatedAt: AT,
      openBlockers: view.blockers ?? 0,
    });
  });
  deps.registry.workRunner = { read } as unknown as WorkRunner;
  deps.registry.trackerTicket = async () => null;
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets: Object.entries(issues)
      .filter(([, issue]) => (issue.state ?? 'open') === state)
      .map(([number, issue]) => ({
        ticket: number,
        title: issue.title,
        labels: issue.labels,
        closedAt: issue.state ? AT : null,
        updatedAt: AT,
        outcome: issue.reason === 'completed' ? 'Completed' : 'Closed',
        url: `https://github.com/fixture/shared/issues/${number}`,
      })),
  });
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

/** Runs a read on fake time, letting `ms` pass before it must have answered. */
async function after<T>(ms: number, read: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  try {
    const answer = read();
    await vi.advanceTimersByTimeAsync(ms);
    return await answer;
  } finally {
    vi.useRealTimers();
  }
}

const PLANNED = [REQUEST, STEP, EDIT];
const TAB = ['workflow', 'timeline', 'detail'];

describe('the Ticket tab while aiur is off', () => {
  it("shows its owner a parked step's scope, acceptance and state, with no read failing", async () => {
    const { get, deps } = await setup(PLANNED);
    const [workflow, timeline, detail] = await Promise.all(TAB.map((read) => get(`/tickets/62/${read}`)));
    // The tab reads the ticket's own detail only when this says why there is no workflow.
    expect(workflow).toEqual({ status: 200, body: { workflow: null, source: 'off' } });
    expect(timeline).toMatchObject({ status: 200, body: { timeline: [], source: 'off' } });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      title: 'First playable: light five fireflies',
      // Its request's open issue blocks it too, but Activity lists it as parked and the tab must not disagree.
      status: 'parked',
      plan: {
        included: ['One forest clearing', 'Five fireflies to light'],
        excluded: ['A second level'],
        acceptance: ['All five fireflies light up', 'The game says when all are lit'],
      },
    });
    // The planner writes the summary for the worker, so the creator never gets it.
    expect(JSON.stringify(detail.body)).not.toContain('docs/decisions.json');
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
    for (const read of TAB) {
      expect((await get(`/tickets/62/${read}`, ids.other)).status).toBe(404);
      expect((await get(`/tickets/71/${read}`)).status).toBe(404);
    }
  });

  it('calls a step queued while only its own request holds it back', async () => {
    // Every step of a real game starts so: queued, and blocked by its request's issue until a build slot is free.
    const { get } = await setup(PLANNED, {
      ...ISSUES,
      62: { title: 'First playable', labels: ['game:firefly', 'agent:todo'], blockers: 1 },
    });
    expect((await get('/tickets/62/detail')).body.status).toBe('queued');
    expect((await get('/build-order/plan')).body.tickets[0].status).toBe('queued');
  });

  it('shows the scope without guessing a state when the labels cannot be read', async () => {
    const { get, deps } = await setup(PLANNED);
    deps.registry.trackerTickets = async () => {
      throw new Error('GitHub 502');
    };
    // Parked, queued and stopped differ only by label.
    expect((await get('/tickets/62/detail')).body).toMatchObject({
      status: 'unknown',
      plan: { excluded: ['A second level'] },
    });
  });

  it('gives up on a read that never answers, so the tab can offer Retry', async () => {
    const { get, read } = await setup(PLANNED);
    read.mockImplementation(() => new Promise<never>(() => undefined));
    expect((await after(10_000, () => get('/tickets/62/detail'))).status).toBe(503);
  });

  it('reads a timeline for the QA game only, which has its own stand-in for aiur', async () => {
    const { get, deps } = await setup(PLANNED);
    expect((await get('/tickets/62/timeline')).body).toEqual({ timeline: [], source: 'off' });
    const event = { at: AT, kind: 'round_started', label: null };
    const ticketDetail = async () => ({ identifier: QA_TICKET, url: null, timeline: [{ ...event, detail: null }] });
    deps.aiurClientForGame = async () => ({ ticketDetail }) as unknown as AiurClient;
    writeQaState(deps.db, {
      userId: ids.owner,
      email: 'qa@example.test',
      gameId: ids.game,
      decisions: [],
      received: [],
    });
    expect((await get(`/tickets/${QA_TICKET}/timeline`)).body).toEqual({ timeline: [{ ...event, quote: null }] });
  });

  it("shows a finished planner its request's scope, without the acceptance of tickets it did not file", async () => {
    const { get } = await setup(PLANNED);
    const reads = await Promise.all(TAB.map((read) => get(`/tickets/60/${read}`)));
    expect(reads.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(reads[2]!.body).toMatchObject({
      status: 'done',
      plan: { included: ['A calm forest at night'], excluded: ['Combat'], acceptance: [] },
    });
  });

  it('shows a ticket no job filed as its title and state', async () => {
    const { get } = await setup(PLANNED);
    expect((await get('/tickets/70/detail')).body).toMatchObject({
      title: 'Filed by hand',
      status: 'queued',
      plan: { included: [], excluded: [], acceptance: [] },
    });
  });
});

describe('Build order while aiur is off', () => {
  it('lists the parked first playable as the one step of a new plan', async () => {
    const { get, deps } = await setup([REQUEST, STEP]);
    // The published app heads Activity's List with the totals of `features`, so a plan must never be one of them.
    expect(await get('/build-order')).toEqual({ status: 200, body: { features: [], plan: 'plan', source: 'off' } });
    const { status, body } = await get('/build-order/plan');
    expect(status).toBe(200);
    // Read it as the web does: a document its parser rejects or calls incomplete would not draw the plan.
    const parsed = parseBuildOrder(body);
    if (!parsed.ok) throw new Error(parsed.error.message);
    const { document } = parsed;
    expect([document.title, document.status]).toEqual(['Firefly Night', 'known']);
    expect(document.tickets.map(({ number, title, status, wave }) => [number, title, status, wave])).toEqual([
      [62, 'First playable: light five fireflies', 'planned', 1],
    ]);
    // The game menu's Build order heads its rows with these, and says "Phase unknown" and "Lane unknown" without them.
    expect([document.tickets[0]!.phase, document.tickets[0]!.lane]).toEqual([1, document.lanes[0]!.key]);
    expect(document.progress).toMatchObject({ total: 1, done: 0, open: 1, percent: 0 });
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
  });

  it("counts the planner's steps, each in its own state, and leaves later requests out", async () => {
    const { get } = await setup([...PLANNED, NEXT], {
      ...ISSUES,
      62: { title: 'First playable', labels: ['game:firefly'], state: 'closed', reason: 'completed' },
    });
    const { body } = await get('/build-order/plan');
    // An edit (64) asked for in chat is not a step of the plan, however busy it is.
    expect(body.tickets.map((row: { number: number; status: string }) => [row.number, row.status])).toEqual([
      [62, 'done'],
      [63, 'running'],
    ]);
    expect(body.progress).toMatchObject({ total: 2, done: 1, open: 1, percent: 50, by_status: { running: 1 } });
  });

  it.each([
    ['cancelled', { labels: ['agent:cancelled'], state: 'closed', reason: 'not_planned' }, 'not_planned'],
    ['closed without shipping', { labels: [], state: 'closed', reason: 'reopened' }, 'failed'],
    ['stopped on an error', { labels: ['agent:error'] }, 'failed'],
    ['queued', { labels: ['agent:todo'] }, 'queued'],
    ['waiting on a review', { labels: ['agent:human-review'] }, 'running'],
    ['not queued yet', { labels: [] }, 'planned'],
  ] as [string, Omit<Issue, 'title'>, string][])('names a step that is %s', async (_state, issue, expected) => {
    const { get } = await setup([REQUEST, STEP], {
      62: { title: 'First playable', ...issue, labels: ['game:firefly', ...issue.labels] },
    });
    expect((await get('/build-order/plan')).body.tickets[0].status).toBe(expected);
  });

  it("shows each creator only their own game's plan", async () => {
    const { get } = await setup([REQUEST, STEP, DUSK]);
    const steps = async (as: string, game: string) =>
      (await get('/build-order/plan', as, game)).body.tickets.map((step: { number: number }) => step.number);
    expect(await steps(ids.owner, ids.game)).toEqual([62]);
    expect(await steps(ids.other, ids.dusk)).toEqual([71]);
    for (const path of ['/build-order', '/build-order/plan']) expect((await get(path, ids.other)).status).toBe(404);
    // A game whose planner filed nothing has no plan, whatever else its repository holds.
    const unplanned = await setup([REQUEST, EDIT, DUSK]);
    expect((await unplanned.get('/build-order')).body).toEqual({ features: [], source: 'off' });
    expect((await unplanned.get('/build-order/plan')).status).toBe(404);
  });
});

describe('Build order while aiur is off and GitHub is slow or failing', () => {
  it('keeps a step it cannot read, and counts nothing it does not know', async () => {
    const { get, read } = await setup([...PLANNED, NEXT]);
    const facts = read.getMockImplementation()!;
    read.mockImplementation(async (ref) => {
      if (ref.issue === 62) throw new Error('GitHub 502');
      return facts(ref);
    });
    const parsed = parseBuildOrder((await get('/build-order/plan')).body);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(parsed.document.status).toBe('unknown');
    expect(parsed.document.tickets.map(({ title, status }) => [title, status])).toEqual([
      ['First playable: light five fireflies', 'unknown'],
      ['Add a pond', 'running'],
    ]);
    // The unread step may well be done, so "0% complete, 2 open" would be a guess.
    expect(parsed.document.progress).toMatchObject({ total: 2, done: null, open: null, percent: null });
  });

  it('knows a step that has just finished, though neither ticket list has it yet', async () => {
    const { get, deps } = await setup([REQUEST, STEP], {
      62: { title: 'First playable', labels: ['game:firefly'], state: 'closed', reason: 'completed' },
    });
    const [finished] = (await deps.registry.trackerTickets!({ owner: '', name: '' }, 'closed')).tickets;
    // The open list dropped it, and the closed one is up to a minute old.
    deps.registry.trackerTickets = async () => ({ stale: false, tickets: [] });
    // Like the real lookup, this answers with a closed ticket only when asked to.
    deps.registry.trackerTicket = async (_repo, _id, options) => (options?.includeClosed ? finished! : null);
    expect((await get('/build-order/plan')).body).toMatchObject({
      progress: { total: 1, done: 1, percent: 100 },
      tickets: [{ title: 'First playable', status: 'done' }],
    });
    // Its labels no longer matter, so losing the lookup too costs the title and not the state.
    deps.registry.trackerTicket = async () => {
      throw new Error('GitHub 502');
    };
    expect((await get('/build-order/plan')).body.tickets).toMatchObject([{ title: 'Ticket #62', status: 'done' }]);
  });

  it('waits for a slow ticket list instead of losing a step', async () => {
    const { get, deps } = await setup([REQUEST, STEP]);
    const lists = deps.registry.trackerTickets!;
    // A cold list pages through the whole repository, which can take longer than any one step's read may.
    deps.registry.trackerTickets = async (repo, state) => {
      await new Promise((resolve) => setTimeout(resolve, 12_000));
      return lists(repo, state);
    };
    const { body } = await after(12_000, () => get('/build-order/plan'));
    expect(body.tickets).toMatchObject([{ title: 'First playable: light five fireflies', status: 'planned' }]);
  });

  it('does not call a step planned when its labels could not be read', async () => {
    const { get, deps } = await setup([REQUEST, STEP], { 62: { title: 'First playable', labels: ['agent:error'] } });
    deps.registry.trackerTickets = async () => {
      throw new Error('GitHub 502');
    };
    expect((await get('/build-order/plan')).body.tickets).toMatchObject([{ number: 62, status: 'unknown' }]);
  });
});
