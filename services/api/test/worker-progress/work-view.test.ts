import type { AiurClient } from '@ogm/aiur-client';
import { createWorkEventLog, workFacts } from '@ogm/builder';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { listJobs, findJob } from '../../src/jobs/repo.js';
import { listMissing, recordReport } from '../../src/worker-progress/reports.js';
import { boardState } from '../../src/worker-progress/work-view.js';
import { TrackerError, type TrackerTicket } from '../../src/worker-progress/tracker.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// #3434: with aiur off, the game menu's Tasks, Completed and ticket detail read the work runner (#3428), scoped to
// the game by worker-progress/scope.ts, never aiur. A shared repository holds several games' tickets.
const ids = {
  owner: 'u_34340000-0000-4000-8000-000000000001',
  game: 'g_34340000-0000-4000-8000-000000000001',
};
const AT = '2026-12-19T00:00:00.000Z';
const unreachable = new Proxy({} as AiurClient, {
  get: (_target, name) => () => {
    throw new Error(`aiur called: ${String(name)}`);
  },
});

type Issue = {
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

const snapshot = (issues: Record<number, Issue>, state: 'open' | 'closed'): TrackerTicket[] =>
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

async function setup(issues: Record<number, Issue>, aiurEnabled = false) {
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

const OPEN: Record<number, Issue> = {
  1: { title: 'Queued and held', labels: ['game:blobs', 'agent:todo', 'agent:queued', 'source:app', 'hold:art'] },
  2: { title: 'Old slug, building', labels: ['game:blobs-old', 'agent:in-progress'], blockers: 1 },
  3: { title: 'Unlabelled child of a job', labels: ['agent:ci-wait', 'source:app'] },
  4: { title: 'Another game', labels: ['game:dusk', 'agent:todo'] },
  5: { title: 'Two games', labels: ['game:blobs', 'game:dusk', 'agent:in-progress'] },
  6: { title: 'Backlog', labels: ['game:blobs'] },
  7: { title: 'Waiting on review', labels: ['game:blobs', 'agent:human-review'] },
};

describe('board state from the work runner (Open / Active / Closed)', () => {
  const slugs = new Set(['blobs']);
  const facts = (issue: Issue) =>
    workFacts(
      {
        state: issue.state ?? 'open',
        stateReason: issue.reason ?? null,
        labels: issue.labels,
        updatedAt: AT,
        openBlockers: issue.blockers ?? 0,
      },
      issue.pr,
    );
  it.each([
    ['todo is Open: Queued', { labels: ['agent:todo'] }, 'queued'],
    ['queued is Open: Queued', { labels: ['agent:queued'] }, 'queued'],
    ['in-progress is Active: Building', { labels: ['agent:in-progress'] }, 'in-progress'],
    ['rework is Active', { labels: ['agent:rework'] }, 'rework'],
    ['ci-wait is Active with checks', { labels: ['agent:ci-wait'] }, 'ci-wait'],
    ['human-review is Active with review', { labels: ['agent:human-review'] }, 'human-review'],
    ['merging is Active', { labels: ['agent:merging'] }, 'merging'],
    ["a game's own lane label is Active", { labels: ['blobs:human-review'] }, 'human-review'],
    ['an open error is Stopped', { labels: ['agent:error'] }, 'error'],
    ['parked is not queued', { labels: ['agent:parked'] }, 'parked'],
    ['no lane label is backlog, not listed', { labels: [] }, null],
    ['blocked stays its state', { labels: ['agent:todo', 'agent:blocked'] }, 'queued'],
    ['held stays its state', { labels: ['agent:in-progress', 'hold:art'] }, 'in-progress'],
    [
      'PR merged is Closed: Done',
      { labels: [], state: 'closed', reason: 'completed', pr: { number: 9, merged: true } },
      'done',
    ],
    [
      'closed unmerged is Closed: Stopped',
      { labels: [], state: 'closed', reason: 'not_planned', pr: { number: 9, merged: false } },
      'stopped',
    ],
    ['closed in error is Stopped', { labels: ['agent:error'], state: 'closed', reason: 'completed' }, 'stopped'],
  ] as [string, Issue, string | null][])('%s', (_name, issue, expected) => {
    expect(boardState(facts(issue), issue.labels, slugs)).toBe(expected);
  });
});

describe('with aiur off, the menu reads the work runner', () => {
  it("lists only this game's queued and building tickets, with blocked and held as flags", async () => {
    const { get, runner, deps } = await setup(OPEN);
    const { status, body } = await get('/workers');
    expect(status).toBe(200);
    expect(body).toMatchObject({ daemonUnavailable: false, trackerStale: false, aiur: 'off' });
    const rows = Object.fromEntries(
      (body.workers as { ticket: string; state: string; held: boolean; blocked: boolean }[]).map((row) => [
        row.ticket,
        [row.state, row.held, row.blocked],
      ]),
    );
    expect(rows).toEqual({
      '1': ['queued', true, false],
      '2': ['in-progress', false, true],
      '3': ['ci-wait', false, false],
      '7': ['human-review', false, false],
    });
    // Other games, conflicting labels and backlog are never read, let alone listed.
    expect(runner.read.mock.calls.map(([ref]) => ref.issue).sort()).toEqual([1, 2, 3, 7]);
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
  });

  it('the activity page also lists stopped and parked tickets; the menu does not', async () => {
    const issues: Record<number, Issue> = {
      40: { title: 'Errored', labels: ['game:blobs', 'agent:error'] },
      41: { title: 'Parked', labels: ['game:blobs', 'agent:parked'] },
    };
    const { get } = await setup(issues);
    expect((await get('/workers')).body.workers).toEqual([]);
    const activity = await get('/workers?activity=1');
    expect(activity.body.workers.map((row: { state: string }) => row.state)).toEqual(['error', 'parked']);
  });

  it('a read that fails drops that row and reports the list incomplete instead of failing', async () => {
    const { get, runner, deps } = await setup(OPEN);
    const log = vi.fn();
    deps.log = log;
    runner.read.mockImplementation(async (ref: WorkRef) => {
      throw Object.assign(new Error(`GitHub 502 on ${ref.issue}`), { name: 'HttpError', status: 502 });
    });
    const { status, body } = await get('/workers');
    expect([status, body.workers, body.daemonUnavailable]).toEqual([200, [], true]);
    const work = { 1: 'HttpError:502', 2: 'HttpError:502', 3: 'HttpError:502', 7: 'HttpError:502' };
    expect(log).toHaveBeenCalledWith({ event: 'game_workers_incomplete', gameId: ids.game, work });
  });

  it("a stale tracker snapshot lists only the game's own job tickets", async () => {
    const { get, deps } = await setup(OPEN);
    deps.registry.trackerTickets = async (_repo, state) => ({ stale: true, tickets: snapshot(OPEN, state) });
    const { body } = await get('/workers');
    expect([body.workers.map((row: { ticket: string }) => row.ticket), body.trackerStale]).toEqual([['3'], true]);
  });
});

describe('with aiur off, the menu says how far each task is', () => {
  // Kevin on #2598: "always show progress bars and percent. N/A if an error occurred, but i also want you to identify if
  // that ever happens and find the root".
  const progress = (body: { workers: { ticket: string; percent: number | null; source: string }[] }) =>
    Object.fromEntries(body.workers.map(({ ticket, percent, source }) => [ticket, [percent, source]]));

  it("a started task's percent is the ticked share of its agent's checklist (#1326)", async () => {
    const parked = { title: 'Parked', labels: ['game:blobs', 'agent:parked'] };
    const { get, deps } = await setup({ ...OPEN, 41: parked });
    const checklists: Record<string, string> = {
      2: '## Agent Workpad\n- [x] Road\n- [x] Trees\n- [ ] Stills\n- [ ] Crop',
      3: '## Agent Workpad\n\nNo plan yet.',
      7: '## Agent Workpad\n- [x] Road\n- [x] Stills',
      41: '## Agent Workpad\n- [x] Road\n- [ ] Trees\n- [ ] Stills',
    };
    const workpad = vi.fn<NonNullable<typeof deps.registry.workerWorkpad>>(async (ticket) => checklists[ticket] ?? '');
    deps.registry.workerWorkpad = workpad;
    expect(progress((await get('/workers?activity=1')).body)).toEqual({
      1: [null, 'unknown'],
      2: [50, 'workpad'],
      3: [null, 'unknown'],
      // Every box is ticked, but the task waits for its review: 100% is only for what is done.
      7: [99, 'workpad'],
      41: [33, 'workpad'],
    });
    // A queued task has done nothing yet, so nobody asks. The ticket's last change says whether to read it again.
    expect(workpad.mock.calls.map(([ticket, , updatedAt]) => [ticket, updatedAt]).sort()).toEqual(
      ['2', '3', '41', '7'].map((ticket) => [ticket, AT]),
    );
  });

  it('a percent that cannot be read says so on its row, and is logged once with its ticket and the kind of error', async () => {
    const { get, deps } = await setup(OPEN);
    const log = vi.fn();
    deps.log = log;
    const incomplete = () => log.mock.calls.flat().filter(({ event }) => event === 'game_workers_incomplete');
    deps.registry.workerWorkpad = async (ticket) => {
      if (ticket === '2') throw new TrackerError(403, new Headers());
      if (ticket === '7') return new Promise<never>(() => undefined);
      return '';
    };
    vi.useFakeTimers();
    try {
      for (let poll = 0; poll < 2; poll += 1) {
        const answer = get('/workers');
        await vi.advanceTimersByTimeAsync(10_000);
        const { body } = await answer;
        expect(body.daemonUnavailable).toBe(false);
        expect(progress(body)).toEqual({
          1: [null, 'unknown'],
          2: [null, 'failed'],
          3: [null, 'unknown'],
          7: [null, 'failed'],
        });
      }
    } finally {
      vi.useRealTimers();
    }
    expect(incomplete()).toEqual([
      { event: 'game_workers_incomplete', gameId: ids.game, percent: { 2: 'TrackerError:403', 7: 'TimeoutError' } },
    ]);
  });
});

describe('with aiur off, completed, detail and ticket chat read the work runner', () => {
  it('completed tickets read Completed (Done) only when delivered, Cancelled (Stopped) when closed unmerged or failed', async () => {
    const { get } = await setup({
      20: {
        title: 'Merged',
        labels: ['game:blobs'],
        state: 'closed',
        reason: 'completed',
        pr: { number: 40, merged: true },
        closedAt: '2026-12-19T03:00:00Z',
      },
      21: {
        title: 'Closed unmerged',
        labels: ['game:blobs'],
        state: 'closed',
        reason: 'not_planned',
        pr: { number: 41, merged: false },
        closedAt: '2026-12-19T02:00:00Z',
      },
      22: {
        title: 'Errored',
        labels: ['game:blobs', 'agent:error'],
        state: 'closed',
        reason: 'completed',
        closedAt: '2026-12-19T01:00:00Z',
      },
      23: { title: 'Other game', labels: ['game:dusk'], state: 'closed', reason: 'completed', closedAt: AT },
    });
    const { status, body } = await get('/tickets/completed');
    expect(status).toBe(200);
    expect(body.tickets.map((ticket: { ticket: string; outcome: string }) => [ticket.ticket, ticket.outcome])).toEqual([
      ['20', 'Completed'],
      ['21', 'Cancelled'],
      ['22', 'Cancelled'],
    ]);
    // Merged is not playable: nothing here claims a served build (#3432).
    expect(JSON.stringify(body)).not.toMatch(/playable/i);
  });

  // The web keys Done on `Completed`: a failed read must not upgrade a ticket the tracker only knows as closed.
  it("a completed read that fails keeps the tracker's own outcome", async () => {
    const closed = (reason: string): Issue => ({
      title: reason,
      labels: ['game:blobs'],
      state: 'closed',
      reason,
      closedAt: AT,
    });
    const { get, runner } = await setup({ 30: closed('completed'), 31: closed('not_planned'), 32: closed('reopened') });
    runner.read.mockRejectedValue(new Error('GitHub 502'));
    const { status, body } = await get('/tickets/completed');
    expect(status).toBe(200);
    expect(
      Object.fromEntries(body.tickets.map((t: { ticket: string; outcome: string }) => [t.ticket, t.outcome])),
    ).toEqual({
      '30': 'Completed',
      '31': 'Cancelled',
      '32': 'Closed',
    });
  });

  it("a ticket's detail reads where it stands and its PR; another game's ticket is not found", async () => {
    const { get } = await setup({ ...OPEN, 2: { ...OPEN[2]!, pr: { number: 77, merged: false } } });
    const detail = await get('/tickets/2/detail');
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      ticket: '2',
      title: 'Old slug, building',
      status: 'blocked',
      running: true,
      pr: { number: 77, url: 'https://github.com/fixture/shared/pull/77', state: 'not_merged' },
      media: [],
    });
    expect((await get('/tickets/3/detail')).body).toMatchObject({ status: 'ci_wait' });
    expect((await get('/tickets/1/detail')).body).toMatchObject({ status: 'held', running: false, pr: null });
    expect((await get('/tickets/4/detail')).status).toBe(404);
    expect((await get('/tickets/5/detail')).status).toBe(404);
  });
});

describe('with aiur off, ticket chat writes through the work runner', () => {
  // #3761: the repository's whole closed list outlasts the app's wait, so opening a finished task must not read it.
  it("a finished ticket no job filed opens from its own read, and another game's is still refused", async () => {
    const closed = { state: 'closed', reason: 'completed', closedAt: AT } as const;
    const issues: Record<number, Issue> = {
      40: { title: 'Filed by hand', labels: ['game:blobs'], ...closed },
      41: { title: 'Other game', labels: ['game:dusk'], ...closed },
    };
    const { deps, get } = await setup(issues);
    const list = vi.fn(deps.registry.trackerTickets!);
    deps.registry.trackerTickets = list;
    deps.registry.trackerTicket = async (_repo, ticket, options) =>
      (options?.includeClosed && snapshot(issues, 'closed').find((item) => item.ticket === ticket)) || null;

    expect((await get('/tickets/40/detail')).body).toMatchObject({ ticket: '40', title: 'Filed by hand' });
    expect((await get('/tickets/41/detail')).status).toBe(404);
    expect(list.mock.calls.map(([, state]) => state)).not.toContain('closed');
  });

  it("a creator's ticket message goes through the runner, only to this game's tickets", async () => {
    const { app, runner, deps } = await setup(OPEN);
    const send = (ticket: string, id: string) =>
      app.request(`/api/v1/games/${ids.game}/tickets/${ticket}/conversation`, {
        method: 'POST',
        headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Make it bluer', id }),
      });
    const sent = await send('3', 'msg-1');
    expect([sent.status, await sent.json()]).toEqual([200, { status: 'sent' }]);
    expect(runner.message).toHaveBeenCalledWith({ repo: 'fixture/shared', issue: 3 }, 'Make it bluer', 'msg-1');
    expect((await send('4', 'msg-2')).status).toBe(404);
    expect((await send('5', 'msg-3')).status).toBe(404);
    // The runner carries text only, so files are refused rather than reported sent.
    const withFile = await app.request(`/api/v1/games/${ids.game}/tickets/3/conversation`, {
      method: 'POST',
      headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'See this', id: 'msg-4', attachments: ['a1'] }),
    });
    expect(withFile.status).toBe(409);
    expect(runner.message).toHaveBeenCalledTimes(1);
    const conversation = await app.request(`/api/v1/games/${ids.game}/tickets/3/conversation`, {
      headers: asUser(ids.owner),
    });
    expect(await conversation.json()).toMatchObject({
      messages: [{ text: 'Make it bluer' }],
      workerUnavailable: false,
    });
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
  });

  it('while aiur is on, the runner does not replace it', async () => {
    const { get, runner } = await setup(OPEN, true);
    await get('/workers');
    expect(runner.read).not.toHaveBeenCalled();
  });
});

// #3934: the agent's own number stands ahead of its checklist, on the task and on its job.
describe('a reported percent', () => {
  const issues: Record<number, Issue> = {
    3: { title: 'Building', labels: ['game:blobs', 'agent:in-progress'] },
  };
  const ref = { repo: 'fixture/shared', issue: 3 };
  const report = (percent: number) => ({ percent, reason: 'left: review', agent: 'worker' });
  type Row = { percent: number | null; source: string; old?: boolean; activeAt?: string };
  const rows = async (get: Awaited<ReturnType<typeof setup>>['get']) =>
    (await get('/workers?activity=1')).body.workers as Row[];

  it('shows the last one, marked old after 30 minutes, and never 100 while open', async () => {
    const { get, deps } = await setup(issues);
    const tickets = [{ key: 'k', skills: [], dependsOn: [], acceptanceCriteria: [] }];
    const plan = { title: 'Child', summary: '', scope: { included: [], excluded: [] }, tickets };
    deps.db
      .update(schema.jobs)
      .set({
        plan: JSON.stringify(plan),
        reservation: JSON.stringify({ amountMicroUsd: 0, sizeClass: 'small', confidence: 'low' }),
      })
      .run();
    deps.registry.workerWorkpad = async () => '- [x] one\n- [ ] two';
    expect((await rows(get))[0]).toMatchObject({ percent: 50, source: 'workpad' });

    recordReport(deps.db, ref, report(100));
    expect((await rows(get))[0]).toMatchObject({ percent: 99, source: 'report' });
    expect((await rows(get))[0]!.old).toBeUndefined();
    expect(findJob(deps.db, 'j_3434')).toMatchObject({ progressPercent: 99 });

    recordReport(deps.db, ref, report(30), new Date(Date.now() - 31 * 60_000));
    expect((await rows(get))[0]).toMatchObject({ percent: 30, old: true });
    expect(listJobs(deps.db, ids.game)[0]).toMatchObject({ progressPercent: 30, progressOld: true });
  });

  it('forgets the number of a run before the ticket was queued again', async () => {
    const { get, deps } = await setup(issues);
    recordReport(deps.db, ref, report(80), new Date('2026-12-01T00:00:00Z'));
    createWorkEventLog(deps.db).record(ref, 'ticket.queued');
    expect((await rows(get))[0]).toMatchObject({ percent: null, source: 'unknown' });
  });

  // #5195: a worker that tells no step still shows that it is at work.
  it('says when the worker was last active while nobody has told its step lately', async () => {
    const { get, deps } = await setup({ ...issues, 5: { title: 'Waiting', labels: ['game:blobs', 'agent:ci-wait'] } });
    const active = vi.fn(async (): Promise<string | undefined> => AT);
    deps.registry.workerActiveAt = active;
    const [building, waiting] = await rows(get);
    expect(building).toMatchObject({ percent: null, activeAt: AT });
    expect(waiting).not.toHaveProperty('activeAt');

    recordReport(deps.db, ref, report(30), new Date(Date.now() - 31 * 60_000));
    expect((await rows(get))[0]).toMatchObject({ percent: 30, old: true, activeAt: AT });
    recordReport(deps.db, ref, report(40));
    expect((await rows(get))[0]).not.toHaveProperty('activeAt');
  });

  it('lists the task all the same when its last activity is not known', async () => {
    const { get, deps } = await setup(issues);
    deps.registry.workerActiveAt = async () => undefined;
    expect((await rows(get))[0]).not.toHaveProperty('activeAt');
    deps.registry.workerActiveAt = async () => {
      throw new Error('unreadable');
    };
    expect((await rows(get))[0]).toMatchObject({ source: 'unknown' });
  });

  it('records a checklist that cannot be read, and a quiet worker with no number', async () => {
    const { get, deps } = await setup(issues);
    deps.registry.workerWorkpad = async () => {
      throw new TrackerError(502, new Headers());
    };
    await rows(get);
    expect(listMissing(deps.db)).toMatchObject([{ issue: 3, agent: 'worker', step: 'read_checklist' }]);

    deps.registry.workerWorkpad = async () => '';
    createWorkEventLog(deps.db, () => new Date(Date.now() - 11 * 60_000)).record(ref, 'ticket.started');
    await rows(get);
    expect(listMissing(deps.db)).toMatchObject([{ issue: 3, step: 'in-progress', error: 'no_report' }]);
  });
});
