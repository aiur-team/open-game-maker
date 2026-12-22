import { createHash } from 'node:crypto';
import type { WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { like } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClosedTickets, startTracker } from '../../src/worker-progress/closed-tickets.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// #3789: finished tasks are answered from a stored copy that a timer keeps up to date, never by reading GitHub's whole
// list in the request. This GitHub lists its issues as the real one does: newest change first, `since` included.
const NOW = '2026-12-22T10:00:00Z';
const repo = { owner: 'fixture', name: 'shared' };
const owner = 'u_37890000-0000-4000-8000-000000000001';

type Issue = { title?: string; labels?: string[]; closed?: string; updated: string; pr?: boolean };
const closedAt = (time: string): Issue => ({ closed: time, updated: time });

function github(issues: Record<number, Issue>) {
  const asked: string[] = [];
  const answer = (input: string | URL | Request, init?: RequestInit): Response => {
    const { searchParams: query } = new URL(String(input));
    const [state, since, page] = [query.get('state'), query.get('since'), Number(query.get('page'))];
    const rows = Object.entries(issues)
      .filter(([, issue]) => state === 'all' || (state === 'closed') === Boolean(issue.closed))
      .filter(([, issue]) => !since || Date.parse(issue.updated) >= Date.parse(since))
      .sort(([, a], [, b]) => b.updated.localeCompare(a.updated))
      .slice((page - 1) * 100, page * 100)
      .map(([number, issue]) => ({
        number: Number(number),
        title: issue.title ?? `Task ${number}`,
        body: 'A long text that nothing here reads',
        labels: (issue.labels ?? ['game:blobs']).map((name) => ({ name })),
        state: issue.closed ? 'closed' : 'open',
        state_reason: issue.closed ? 'completed' : null,
        closed_at: issue.closed ?? null,
        updated_at: issue.updated,
        ...(issue.pr ? { pull_request: {} } : {}),
      }));
    const body = JSON.stringify(rows);
    const etag = `"${createHash('sha1').update(body).digest('hex')}"`;
    const unchanged = new Headers(init?.headers).get('if-none-match') === etag;
    asked.push(`${state}${since ? ` since ${since}` : ''}, page ${page}${unchanged ? ', unchanged' : ''}`);
    return unchanged ? new Response(null, { status: 304 }) : new Response(body, { headers: { etag } });
  };
  const fetcher = vi.fn<typeof fetch>(async (input, init) => answer(input, init));
  const fullReads = () => asked.filter((question) => question === 'all, page 1').length;
  return { issues, asked, answer, fetcher, fullReads };
}

function setup(issues: Record<number, Issue>) {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
  ]);
  for (const slug of ['blobs', 'dusk'])
    deps.db
      .insert(schema.games)
      .values({
        id: `g_${slug}`,
        ownerId: slug === 'blobs' ? owner : 'u_other',
        title: slug,
        slug,
        githubOwner: repo.owner,
        githubRepo: repo.name,
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: NOW,
      })
      .run();
  const read = vi.fn<WorkRunner['read']>().mockResolvedValue({} as Awaited<ReturnType<WorkRunner['read']>>);
  deps.registry.workRunner = { read } as unknown as WorkRunner;
  const hub = github(issues);
  vi.stubGlobal('fetch', hub.fetcher);
  const start = (fetcher: typeof fetch = hub.fetcher) => {
    const closed = createClosedTickets(deps, 'token', fetcher);
    stops.push(closed.start());
    return closed;
  };
  const stored = () => deps.db.select().from(schema.appMeta).where(like(schema.appMeta.key, 'closed-tickets:%')).all();
  return { deps, hub, read, start, stored };
}

const stops: (() => void)[] = [];
const noAnswer = () => new Promise<Response>(() => {});
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000);
const numbers = async (closed: ReturnType<typeof createClosedTickets>, from = repo) =>
  (await closed.read(from)).tickets.map((ticket) => ticket.ticket);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('closed tickets follow GitHub', () => {
  it('reads all tickets once, however many ask, and then only what changed', async () => {
    const issues: Record<number, Issue> = { 500: { updated: '2026-12-22T09:00:00Z' } };
    for (let number = 1; number <= 150; number += 1) issues[number] = closedAt('2026-12-01T00:00:00Z');
    issues[151] = { ...closedAt('2026-12-22T09:59:00Z'), pr: true };
    const { hub, start } = setup(issues);
    const closed = start();
    const answers = await Promise.all([closed.read(repo), closed.read(repo), closed.read({ ...repo, name: 'Shared' })]);
    for (const { tickets, stale } of answers) expect([tickets.length, stale]).toEqual([150, false]);
    expect(hub.asked).toEqual(['all, page 1', 'all, page 2', 'all since 2026-12-22T09:58:00.000Z, page 1']);
    await seconds(40);
    expect(hub.asked.slice(3)).toEqual([
      'all since 2026-12-22T09:58:00.000Z, page 1, unchanged',
      'all since 2026-12-22T09:58:00.000Z, page 1, unchanged',
    ]);
  });

  it('shows a task within 20 seconds of its end, renames it, and drops it when it is reopened', async () => {
    const { hub, start } = setup({ 1: closedAt('2026-12-20T00:00:00Z'), 2: { updated: '2026-12-22T09:00:00Z' } });
    const closed = start();
    expect(await numbers(closed)).toEqual(['1']);
    hub.issues[2] = closedAt('2026-12-22T10:00:05Z');
    await seconds(20);
    expect(await numbers(closed)).toEqual(['1', '2']);
    hub.issues[1] = { ...hub.issues[1]!, title: 'New name', updated: '2026-12-22T10:00:30Z' };
    hub.issues[2] = { updated: '2026-12-22T10:00:31Z' };
    await seconds(20);
    expect((await closed.read(repo)).tickets).toMatchObject([{ ticket: '1', title: 'New name' }]);
  });

  it('does not miss a second change in the same second', async () => {
    const { hub, start } = setup({ 1: closedAt('2026-12-22T09:59:59Z') });
    const closed = start();
    expect(await numbers(closed)).toEqual(['1']);
    hub.issues[2] = closedAt('2026-12-22T09:59:59Z');
    await seconds(20);
    expect(await numbers(closed)).toEqual(['1', '2']);
  });

  it('loses no ticket when another is reopened while all are read', async () => {
    const issues: Record<number, Issue> = {};
    for (let number = 1; number <= 150; number += 1) issues[number] = closedAt('2026-12-01T00:00:00Z');
    const { hub, start } = setup(issues);
    hub.fetcher.mockImplementationOnce(async (input, init) => {
      const firstPage = hub.answer(input, init);
      hub.issues[5] = { updated: '2026-12-22T10:00:01Z' };
      return firstPage;
    });
    const all = Object.keys(issues).filter((number) => number !== '5');
    expect(await numbers(start())).toEqual(all);
  });

  // GitHub's changes never mention these.
  it('drops a deleted or moved ticket with the next full read', async () => {
    const { hub, start } = setup({ 1: closedAt('2026-12-20T00:00:00Z'), 2: closedAt('2026-12-21T00:00:00Z') });
    const closed = start();
    expect(await numbers(closed)).toEqual(['1', '2']);
    delete hub.issues[1];
    await seconds(60);
    expect(await numbers(closed)).toEqual(['1', '2']);
    await seconds(6 * 3600);
    expect(await numbers(closed)).toEqual(['2']);
    expect(hub.fullReads()).toBe(2);
  });

  it('starts a repository without closed tickets, and follows one that no game is linked to', async () => {
    const { hub, start } = setup({});
    const closed = start();
    const other = { ...repo, name: 'core' };
    expect(await closed.read(other)).toEqual({ tickets: [], stale: false });
    hub.issues[1] = closedAt('2026-12-22T10:00:05Z');
    await seconds(300);
    hub.fetcher.mockImplementation(noAnswer);
    expect(await numbers(closed, other)).toEqual(['1']);
  });
});

describe('closed tickets while GitHub cannot be read', () => {
  it('keeps the last good copy, and waits as long as GitHub asks', async () => {
    const { deps, hub, start } = setup({ 1: closedAt('2026-12-20T00:00:00Z') });
    const closed = start();
    expect(await closed.read(repo)).toMatchObject({ stale: false });
    hub.fetcher.mockImplementation(async () => new Response('', { status: 403, headers: { 'retry-after': '300' } }));
    const before = hub.fetcher.mock.calls.length;
    await seconds(300);
    expect(hub.fetcher.mock.calls.length - before).toBe(1);
    expect(await closed.read(repo)).toMatchObject({ tickets: [{ ticket: '1' }], stale: true });
    await seconds(600);
    expect(hub.fetcher.mock.calls.length - before).toBe(3);
    expect(deps.lines.filter((line) => line.event === 'closed_tickets_unavailable')).toEqual([
      { event: 'closed_tickets_unavailable', repo: 'fixture/shared', error: 'TrackerError:403' },
    ]);
    hub.fetcher.mockImplementation(async (input, init) => hub.answer(input, init));
    await seconds(300);
    expect(await closed.read(repo)).toMatchObject({ tickets: [{ ticket: '1' }], stale: false });
  });

  it('has the list at once after a restart, and lets who needs the current one wait for GitHub', async () => {
    const { hub, start } = setup({ 1: closedAt('2026-12-20T00:00:00Z') });
    const before = (await start().read(repo)).tickets;
    stops.pop()!();
    hub.issues[2] = closedAt('2026-12-22T10:00:01Z');
    hub.fetcher.mockImplementation(async (input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      return hub.answer(input, init);
    });
    const closed = start();
    const current = closed.read(repo);
    expect(await closed.read(repo, { lastGood: true })).toEqual({ tickets: before, stale: true });
    await seconds(5);
    expect(await current).toMatchObject({ tickets: [{ ticket: '1' }, { ticket: '2' }], stale: false });
  });
});

describe('the stored copy of closed tickets', () => {
  it('holds only what is used, and is written only when that changed', async () => {
    const { deps, hub, start, stored } = setup({
      1: { ...closedAt('2026-12-20T00:00:00Z'), labels: ['game:blobs', 'role:ui', 'agent:done', 'priority:1'] },
      2: { updated: '2026-12-22T09:00:00Z' },
    });
    await start().read(repo);
    const ticket = {
      ticket: '1',
      title: 'Task 1',
      labels: ['game:blobs', 'agent:done'],
      closedAt: '2026-12-20T00:00:00Z',
      outcome: 'Completed',
    };
    expect(stored().map(({ key, value }) => [key, JSON.parse(value)])).toEqual([
      ['closed-tickets:fixture/shared', { since: '2026-12-22T09:00:00Z', readAt: Date.parse(NOW), tickets: [ticket] }],
    ]);
    const writes = () => (deps.sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
    const before = writes();
    // A new comment on a running and on a finished task, then a full read.
    hub.issues[2] = { updated: '2026-12-22T10:00:10Z' };
    hub.issues[1] = { ...hub.issues[1]!, updated: '2026-12-22T10:00:11Z' };
    await seconds(20);
    await seconds(6 * 3600);
    expect(hub.fullReads()).toBe(2);
    expect(writes()).toBe(before);
  });

  it('never replaces the newer one of another API process', async () => {
    const { hub, start, stored } = setup({ 1: closedAt('2026-12-20T00:00:00Z') });
    let release = () => {};
    const slow = start(async (input, init) => {
      const answer = hub.answer(input, init);
      if (hub.issues[2] && !hub.issues[3]) await new Promise<void>((resolve) => (release = resolve));
      return answer;
    });
    const quick = start();
    await Promise.all([slow.read(repo), quick.read(repo)]);
    hub.issues[2] = closedAt('2026-12-22T10:00:10Z');
    await seconds(20);
    hub.issues[3] = closedAt('2026-12-22T10:00:30Z');
    await seconds(20);
    expect(await numbers(quick)).toEqual(['1', '2', '3']);
    // The slow process only now gets its answer from before task 3 ended.
    release();
    await seconds(0);
    expect(await numbers(slow)).toEqual(['1', '2']);
    expect(JSON.parse(stored()[0]!.value)).toMatchObject({ since: '2026-12-22T10:00:30Z', tickets: { length: 3 } });
  });
});

describe('the tracker in the API', () => {
  it('answers a game with its own finished tasks without waiting for GitHub', async () => {
    const { deps, hub, read, start } = setup({
      1: closedAt('2026-12-20T00:00:00Z'),
      2: { ...closedAt('2026-12-21T00:00:00Z'), labels: ['game:dusk'] },
      3: { ...closedAt('2026-12-21T00:00:00Z'), labels: ['game:blobs', 'agent:error'] },
    });
    await start().read(repo);
    stops.pop()!();
    hub.fetcher.mockImplementation(noAnswer);
    stops.push(startTracker(deps, 'token'));
    const { app } = await makeApp(deps);
    const get = (game: string) => app.request(`/api/v1/games/${game}/tickets/completed`, { headers: asUser(owner) });
    const { tickets } = (await (await get('g_blobs')).json()) as { tickets: { ticket: string; outcome: string }[] };
    expect(tickets.map(({ ticket, outcome }) => [ticket, outcome])).toEqual([
      ['3', 'Cancelled'],
      ['1', 'Completed'],
    ]);
    expect(tickets[1]).toMatchObject({ title: 'Task 1', url: 'https://github.com/fixture/shared/issues/1' });
    expect((await get('g_dusk')).status).toBe(404);
    expect(read).not.toHaveBeenCalled();
  });

  it('leaves a task out of an old copy when the newer open list holds it again', async () => {
    const { deps, hub } = setup({ 1: closedAt('2026-12-20T00:00:00Z'), 2: closedAt('2026-12-21T00:00:00Z') });
    stops.push(startTracker(deps, 'token'));
    const list = async (state: 'open' | 'closed') =>
      (await deps.registry.trackerTickets!(repo, state)).tickets.map(({ ticket }) => ticket);
    expect(await list('closed')).toEqual(['1', '2']);
    hub.issues[2] = { updated: '2026-12-22T10:00:01Z' };
    hub.fetcher.mockImplementation(async (input, init) =>
      String(input).includes('state=open') ? hub.answer(input, init) : new Response('', { status: 502 }),
    );
    await seconds(180);
    expect(await list('closed')).toEqual(['1', '2']);
    expect(await list('open')).toEqual(['2']);
    expect(await list('closed')).toEqual(['1']);
  });

  it('reads each task that just ended through the work runner, which notes the time, until that worked', async () => {
    const { hub, read, start } = setup({ 1: closedAt('2026-12-20T00:00:00Z') });
    await start().read(repo);
    await seconds(20);
    expect(read).not.toHaveBeenCalled();
    hub.issues[2] = closedAt('2026-12-22T10:00:25Z');
    // A job's task may have no label.
    hub.issues[3] = { ...closedAt('2026-12-22T10:00:26Z'), labels: [] };
    read.mockRejectedValueOnce(new Error('502'));
    await seconds(120);
    expect(read.mock.calls.map(([{ issue }]) => issue)).toEqual([2, 3, 2]);
    // A deleted one is not read for ever.
    read.mockRejectedValue(new Error('404'));
    hub.issues[4] = closedAt('2026-12-22T10:02:25Z');
    await seconds(600);
    expect(read).toHaveBeenCalledTimes(3 + 5);
  });

  it('asks GitHub nothing without a token, as in the prod role', async () => {
    const { deps, hub } = setup({ 1: closedAt('2026-12-20T00:00:00Z') });
    stops.push(startTracker(deps, undefined));
    await seconds(60);
    expect(hub.fetcher).not.toHaveBeenCalled();
    expect(deps.registry.trackerTickets).toBeNull();
  });
});
