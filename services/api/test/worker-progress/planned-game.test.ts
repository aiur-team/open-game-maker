import type { AiurClient } from '@ogm/aiur-client';
import { workFacts } from '@ogm/builder';
import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { parseBuildOrder } from '../../../../apps/web/vendor/aiur-build-order/src/index.js';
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

type Issue = {
  title: string;
  labels: string[];
  state?: 'closed';
  reason?: string;
  blockers?: number;
  pr?: { number: number; merged: boolean };
  landed?: { commit: string; branch: string; at: string };
};
type Filed = {
  id: string;
  game?: string;
  kind: 'new_game' | 'feature';
  key: string | null;
  worker?: 'external';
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
const FINISHED = { title: 'First playable', labels: ['game:firefly'], state: 'closed', reason: 'completed' } as const;
const LANDED = { landed: { commit: 'c'.repeat(40), branch: 'main', at: AT } };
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

/** GitHub fails every read of titles and labels, though not the runner's own. */
function failTracker({ registry }: { registry: Awaited<ReturnType<typeof setup>>['deps']['registry'] }) {
  const fail = async () => {
    throw new Error('GitHub 502');
  };
  Object.assign(registry, { trackerTickets: fail, trackerTicket: fail });
}

/** What both screens answer once GitHub has had the 10 s that each may wait for it. */
async function afterWaiting(get: Awaited<ReturnType<typeof setup>>['get']) {
  vi.useFakeTimers();
  try {
    const answers = Promise.all([get('/tickets/62/detail'), get('/build-order/plan')]);
    await vi.advanceTimersByTimeAsync(10_000);
    return await answers;
  } finally {
    vi.useRealTimers();
  }
}

const never = () => new Promise<never>(() => undefined);
const PLANNED = [REQUEST, STEP, EDIT];
const TAB = ['workflow', 'timeline', 'detail'];

describe('the Ticket tab while aiur is off', () => {
  it("shows its owner a parked step's scope, acceptance and state, with no read failing", async () => {
    const { get, deps } = await setup(PLANNED);
    const [workflow, timeline, detail] = await Promise.all(TAB.map((read) => get(`/tickets/62/${read}`)));
    // The tab reads the ticket's own detail only when this says why there is no workflow.
    expect(workflow).toEqual({ status: 200, body: { workflow: null, source: 'off' } });
    expect(timeline).toEqual({ status: 200, body: { timeline: [] } });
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
    const waiting = { title: 'Waiting', labels: ['game:firefly', 'agent:todo'], blockers: 1 };
    const started = { ...waiting, labels: ['game:firefly', 'agent:in-progress'] };
    const { get } = await setup([...PLANNED, NEXT], { ...ISSUES, 62: waiting, 63: started, 64: waiting });
    // Every step of a real game starts so: queued, and blocked by its request's issue until a build slot is free.
    expect((await get('/tickets/62/detail')).body.status).toBe('queued');
    expect((await get('/build-order/plan')).body.tickets[0].status).toBe('queued');
    // A step that has started is past that gate and an edit never had one, so their creator should know they are stuck.
    for (const id of [63, 64]) expect((await get(`/tickets/${id}/detail`)).body.status).toBe('blocked');
  });

  it('shows the scope without guessing a state when the labels cannot be read', async () => {
    const { get, deps } = await setup(PLANNED);
    const single = deps.registry.trackerTicket;
    failTracker(deps);
    deps.registry.trackerTicket = single;
    // While only the list fails, the ticket is read by itself and nothing is missing.
    expect((await get('/tickets/62/detail')).body).toMatchObject({ title: ISSUES[62]!.title, status: 'parked' });
    failTracker(deps);
    // Parked, queued and stopped differ only by label.
    expect((await get('/tickets/62/detail')).body).toMatchObject({
      status: 'unknown',
      plan: { excluded: ['A second level'] },
    });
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
      62: { ...FINISHED, ...LANDED },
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
    expect((await get('/build-order/other')).status).toBe(404);
    // A game whose planner filed nothing has no plan, whatever else its repository holds.
    const unplanned = await setup([REQUEST, EDIT, DUSK]);
    expect((await unplanned.get('/build-order')).body).toEqual({ features: [], source: 'off' });
    expect((await unplanned.get('/build-order/plan')).status).toBe(404);
  });
});

describe('what a planned step says beside its status', () => {
  // An outside agent's plan has an order, and the plan's answer said nothing of it (#4797).
  it('says which steps a step waits for, and leaves that out when it does not know', async () => {
    const step = (key: string, dependsOn: string[]) => ({ ...ticket(key, ['It works']), dependsOn });
    const handedIn: Filed = {
      ...STEP,
      id: 'j_outside',
      kind: 'new_game',
      key: null,
      worker: 'external',
      plan: { ...STEP.plan, tickets: [step('art', []), step('level', ['art']), step('boss', ['level', 'music'])] },
      // `music` is not filed yet, so it is no step here, and a later revision of the plan dropped `old`.
      issues: [
        ['new-game', 59],
        ['level', 62],
        ['art', 63],
        ['boss', 64],
        ['old', 70],
      ],
    };
    const { get } = await setup([handedIn], { ...ISSUES, 63: FINISHED });
    const needs = async () =>
      (await get('/build-order/plan')).body.tickets.map((row: { id: string; needs?: string[]; outside?: true }) => [
        row.id,
        row.needs,
        row.outside,
      ]);
    expect(await needs()).toEqual([
      ['62', ['63'], undefined],
      ['63', [], undefined],
      ['64', ['62'], true],
      ['70', undefined, undefined],
    ]);
    // A step an outside agent planned reads the same on its own page.
    expect((await get('/tickets/63/detail')).body.status).toBe('closed');
  });

  // #4883: whoever sees this game may not be allowed to see where the other ticket is.
  it('says nothing of a prerequisite in another repository but that there is one', async () => {
    const step = (key: string, dependsOn: string[], title: string) => ({
      ...ticket(key, ['It works']),
      dependsOn,
      title,
    });
    const steps = (hidden: string[]): Filed => ({
      ...STEP,
      id: 'j_outside',
      kind: 'new_game',
      key: null,
      worker: 'external',
      plan: {
        ...STEP.plan,
        tickets: [
          step('art', [], 'Paint'),
          ...hidden.map((key) => step(key, [], `Title of ${key}`)),
          step('level', ['art', ...hidden], 'Level'),
        ],
      },
      issues: [
        ['level', 62],
        ['art', 63],
      ],
    });
    const plan = async (hidden: string[]) => {
      const { deps, get } = await setup([steps(hidden)]);
      hidden.forEach((key, index) =>
        deps.db
          .insert(schema.jobTickets)
          .values({ jobId: 'j_outside', key, issueNumber: 48_151 + index, repo: 'hidden-owner/hidden-repo', sig: 's' })
          .run(),
      );
      expect((await get('/build-order/plan', ids.other)).status).toBe(404);
      return (await get('/build-order/plan')).body;
    };
    const one = await plan(['hidden-one']);
    expect(one.tickets).toMatchObject([
      { id: '62', needs: ['63'], outside: true },
      { id: '63', needs: [] },
    ]);
    expect(one.tickets[1]).not.toHaveProperty('outside');
    expect(JSON.stringify(one)).not.toMatch(/hidden|4815/u);
    // Not how many there are, either.
    const two = await plan(['hidden-one', 'hidden-two']);
    expect(two.tickets).toEqual(one.tickets);
  });

  it("does not take the request that blocks a planner's step for a step", async () => {
    const { get } = await setup([REQUEST, STEP]);
    expect((await get('/build-order/plan')).body.tickets).toMatchObject([{ id: '62', needs: [], closed: false }]);
  });

  it.each([
    ['done once its commit is on the main branch', 'done', 100, LANDED],
    ['closed when a merged pull request only mentions it', 'closed', 0, { pr: { number: 5, merged: true } }],
    ['closed when closed without a pull request', 'closed', 0, {}],
  ])('calls a finished step %s', async (_how, status, percent, proof) => {
    const { get } = await setup([REQUEST, STEP], { 62: { ...FINISHED, ...proof } });
    const { tickets, progress } = (await get('/build-order/plan')).body;
    expect(tickets).toMatchObject([{ status, closed: true }]);
    expect(tickets[0].landed).toBe('landed' in proof ? true : undefined);
    // No version is served yet, so nothing says whether players have it.
    expect(tickets[0]).not.toHaveProperty('live');
    expect(progress).toMatchObject({ open: 0, percent });
    expect((await get('/tickets/62/detail')).body.status).toBe(status);
  });
});

describe('both screens while GitHub is slow or failing', () => {
  it('gives up on a step that never answers, and keeps the others', async () => {
    const { get, read } = await setup([...PLANNED, NEXT]);
    const facts = read.getMockImplementation()!;
    read.mockImplementation((ref) => (ref.issue === 62 ? never() : facts(ref)));
    const [detail, plan] = await afterWaiting(get);
    // The tab offers Retry on this.
    expect(detail.status).toBe(503);
    expect(plan.body.tickets).toMatchObject([
      { title: 'First playable: light five fireflies', status: 'unknown' },
      { title: 'Add a pond', status: 'running' },
    ]);
  });

  it('keeps the scope and the state it read when the ticket list never answers', async () => {
    const { get, deps } = await setup([REQUEST, STEP], {
      62: { title: 'First playable', labels: ['game:firefly', 'agent:in-progress'] },
    });
    deps.registry.trackerTickets = never;
    const [detail, plan] = await afterWaiting(get);
    // That list only has its title and lane.
    const started = { title: 'Task #62', status: 'working', plan: { excluded: ['A second level'] } };
    expect(detail).toMatchObject({ status: 200, body: started });
    expect(plan.body.tickets).toMatchObject([{ title: 'Task #62', status: 'running' }]);
  });

  it('keeps a step it cannot read, and counts nothing it does not know', async () => {
    const { get, read, deps } = await setup([...PLANNED, NEXT]);
    const log = vi.fn();
    deps.log = log;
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
    // The app shows N/A for it. The log says which step and why, once.
    await get('/build-order/plan');
    expect(log.mock.calls.flat().filter(({ event }) => event === 'game_plan_incomplete')).toEqual([
      { event: 'game_plan_incomplete', gameId: ids.game, work: { 62: 'Error' } },
    ]);
  });

  it('names a finished step without waiting for the list of everything that ever closed', async () => {
    // What blocked it may still be open, which no longer matters.
    const { get, deps } = await setup([REQUEST, STEP], {
      62: { ...FINISHED, ...LANDED, blockers: 1 },
    });
    const lists = deps.registry.trackerTickets!;
    // With 2,000 closed tickets that list takes about 35 s, and the app's proxy gives up on an answer after 26 s.
    deps.registry.trackerTickets = async (repo, state) => (state === 'closed' ? never() : lists(repo, state));
    const finished = { title: 'First playable', status: 'done' };
    expect((await get('/build-order/plan')).body).toMatchObject({ progress: { percent: 100 }, tickets: [finished] });
    expect((await get('/tickets/62/detail')).body).toMatchObject(finished);
    // A closed step's state needs no labels, so without its row only the title is lost.
    failTracker(deps);
    expect((await get('/build-order/plan')).body.tickets).toMatchObject([{ title: 'Task #62', status: 'done' }]);
  });

  it('does not call a step planned when its labels could not be read', async () => {
    const { get, deps } = await setup([REQUEST, STEP], { 62: { title: 'First playable', labels: ['agent:error'] } });
    failTracker(deps);
    expect((await get('/build-order/plan')).body.tickets).toMatchObject([{ number: 62, status: 'unknown' }]);
  });
});
