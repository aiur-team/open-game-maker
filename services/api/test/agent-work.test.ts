import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { TasksPage } from '@ogm/contracts';
import { schema } from '@ogm/db';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { latestReport } from '../src/worker-progress/reports.js';
import type { TrackerTicket } from '../src/worker-progress/tracker.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const user = (n: number) => `u_46970000-0000-4000-8000-00000000000${n}`;
const [OWNER, EDITOR, VIEWER, BOSS] = [1, 2, 3, 4].map(user) as [string, string, string, string];
const BLOBS = 'g_46970000-0000-4000-8000-000000000001';
const DUSK = 'g_46970000-0000-4000-8000-000000000002';
const AT = '2026-12-29T00:00:00.000Z';
const REF = { repo: 'fixture/shared', issue: 1 };

const ticket = (id: string, ...labels: string[]): TrackerTicket => ({
  ticket: id,
  title: `Ticket ${id}`,
  labels,
  closedAt: null,
  updatedAt: AT,
  outcome: 'Closed',
  url: `https://github.com/fixture/shared/issues/${id}`,
});

/** Claims as the GitHub runner keeps them; services/builder/test/work/outside-claim.test.ts covers its rules. */
function runner() {
  const holders = new Map<number, string>();
  return {
    holders,
    read: vi.fn(),
    claim: vi.fn(async ({ issue }: WorkRef, who: string) => {
      if (issue === 3) return 'held' as const;
      if (!holders.has(issue)) holders.set(issue, who);
      return holders.get(issue) === who ? ('claimed' as const) : ('taken' as const);
    }),
    claimedBy: vi.fn(async ({ issue }: WorkRef) => holders.get(issue)),
    finish: vi.fn(async ({ issue }: WorkRef, who: string) =>
      holders.get(issue) === who ? ('finished' as const) : ('not_claimed' as const),
    ),
  };
}

async function setup() {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  deps.config.instanceOwnerId = BOSS;
  const person = (userId: string, platformRole: 'none' | 'admin' = 'none') =>
    ({ kind: 'user', userId, platformRole, capability: 'creator', email: `${userId.at(-1)}@example.test` }) as const;
  installUsers(deps, [person(OWNER), person(EDITOR), person(VIEWER), person(BOSS, 'admin')]);
  const now = new Date(AT);
  for (const id of [EDITOR, VIEWER, BOSS])
    deps.db
      .insert(schema.user)
      .values({
        id,
        email: `${id.at(-1)}@example.test`,
        name: 'Fixture',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  deps.db
    .insert(schema.allowedUsers)
    .values({ email: '4@example.test', role: 'admin', addedBy: 'fixture', addedAt: AT })
    .onConflictDoNothing()
    .run();
  for (const [id, slug] of [
    [BLOBS, 'blobs'],
    [DUSK, 'dusk'],
  ] as const)
    deps.db
      .insert(schema.games)
      .values({
        id,
        slug,
        title: slug,
        ownerId: OWNER,
        githubOwner: 'fixture',
        githubRepo: 'shared',
        githubPath: `games/${slug}`,
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: AT,
      })
      .run();
  for (const [id, access] of [
    [EDITOR, 'edit'],
    [VIEWER, 'play'],
  ] as const)
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: BLOBS, email: `${id.at(-1)}@example.test`, access, updatedBy: OWNER, updatedAt: AT })
      .run();
  deps.registry.trackerTickets = async (_repo, state) => ({
    tickets:
      state === 'open'
        ? [ticket('1', 'game:blobs', 'area:play', 'role:combat'), ticket('2', 'game:dusk'), ticket('3', 'game:blobs')]
        : [],
    stale: false,
  });
  deps.registry.trackerTicket = async () => null;
  deps.registry.ticketConversation = async () => [];
  const work = runner();
  deps.registry.workRunner = work as unknown as WorkRunner;
  const { app } = await makeApp(deps);
  const send = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/v1${path}`, {
      method,
      headers: { ...asUser(who), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, never> };
  };
  const on = (who: string, method: string, path: string, body?: unknown) =>
    send(who, method, `/games/${BLOBS}/tickets/1/${path}`, body);
  const picture = async (who: string) => {
    const bytes = await sharp({ create: { width: 48, height: 32, channels: 3, background: '#456' } })
      .png()
      .toBuffer();
    const response = await app.request(`/api/v1/games/${BLOBS}/tickets/1/conversation/uploads`, {
      method: 'POST',
      headers: { ...asUser(who), 'content-type': 'image/png' },
      body: new Uint8Array(bytes),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };
  return { deps, app, work, send, on, picture };
}

const ASK = { requestId: 'ask-1', question: 'Which jump?', options: [{ label: 'Low' }, { label: 'High' }] };

it('lets one editor claim a ticket, say how far it is and finish it', async () => {
  const { deps, on } = await setup();
  expect((await on(EDITOR, 'GET', 'labels')).body).toEqual({
    ticket: '1',
    title: 'Ticket 1',
    labels: ['game:blobs', 'area:play', 'role:combat'],
  });
  const progress = { percent: 40, reason: 'The jump works' };
  expect(await on(EDITOR, 'POST', 'progress', progress)).toMatchObject({
    status: 409,
    body: { error: 'ticket_not_claimed' },
  });
  expect(await on(EDITOR, 'POST', 'claim')).toEqual({ status: 200, body: { status: 'claimed' } });
  expect((await on(EDITOR, 'POST', 'claim')).status).toBe(200);
  expect(await on(OWNER, 'POST', 'claim')).toMatchObject({ status: 409, body: { error: 'ticket_taken' } });
  expect((await on(OWNER, 'POST', 'progress', progress)).status).toBe(409);
  expect((await on(EDITOR, 'POST', 'progress', progress)).body).toMatchObject(progress);
  expect(latestReport(deps.db, REF)).toMatchObject(progress);
  expect((await on(EDITOR, 'POST', 'progress', { percent: 101, reason: 'x' })).status).toBe(400);
  expect((await on(OWNER, 'POST', 'finish')).body).toMatchObject({ error: 'ticket_not_claimed' });
  expect(await on(EDITOR, 'POST', 'finish')).toEqual({ status: 200, body: { status: 'finished' } });
});

it('refuses who may not edit the game, and tickets of another game', async () => {
  const { on, send, work } = await setup();
  for (const [method, path, body] of [
    ['GET', 'labels'],
    ['POST', 'claim'],
    ['POST', 'progress', { percent: 1, reason: 'x' }],
    ['POST', 'finish'],
    ['POST', 'reviews', ASK],
    ['GET', 'reviews/dec_0123456789abcdef'],
  ] as const) {
    expect((await on(VIEWER, method, path, body)).status, path).toBe(403);
    const other = await send(OWNER, method, `/games/${BLOBS}/tickets/2/${path}`, body);
    expect(other, path).toMatchObject({ status: 404, body: { error: 'ticket_not_found' } });
  }
  expect(work.claim).not.toHaveBeenCalled();
  expect((await send(OWNER, 'POST', `/games/${BLOBS}/tickets/3/claim`)).body).toMatchObject({ error: 'ticket_held' });
});

it('claims nothing while the daemon hands out the tickets', async () => {
  const { deps, on, work } = await setup();
  deps.config.aiurEnabled = true;
  expect(await on(EDITOR, 'POST', 'claim')).toMatchObject({ status: 503, body: { error: 'claims_unavailable' } });
  expect(work.claim).not.toHaveBeenCalled();
});

it("shows a raised decision among the owner's requests and gives the agent the answer", async () => {
  const { on, send, picture } = await setup();
  const options = [
    { label: 'Low', picture: await picture(EDITOR) },
    { label: 'High', picture: await picture(EDITOR) },
  ];
  const ask = { ...ASK, options, recommend: 2 };
  const raised = await on(EDITOR, 'POST', 'reviews', ask);
  expect(raised.status).toBe(201);
  const id = raised.body.id as string;
  /* A repeat of the same request, after a lost answer, raises nothing new. */
  expect((await on(EDITOR, 'POST', 'reviews', ask)).body).toEqual(raised.body);
  expect((await on(EDITOR, 'GET', `reviews/${id}`)).body).toEqual({ id, status: 'open' });

  const tasks = TasksPage.parse((await send(BOSS, 'GET', '/me/tasks')).body).tasks;
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({
    identity: { source: 'game', game_id: BLOBS, ticket: '1', command_id: id },
    command: { question: 'Which jump?', recommend: '2', job_id: null, version: 1 },
  });
  const [low] = tasks[0]!.command.options;
  expect(low).toMatchObject({ id: '1', label: 'Low', media: { width: 48, height: 32, kind: 'image' } });
  for (const path of ['/me/commands', `/games/${BLOBS}/commands`])
    expect((await send(BOSS, 'GET', path)).body.commands, path).toMatchObject([{ decision_id: id }]);
  expect((await send(BOSS, 'GET', '/notifications')).body).toMatchObject([{ kind: 'review.ready' }]);

  const answer = {
    option_id: '1',
    version: 1,
    review: { likes: ['1'], dislikes: [{ option_id: '2', reason: 'Floaty' }] },
  };
  const path = `/games/${BLOBS}/commands/${id}/answer`;
  expect((await send(EDITOR, 'POST', path, answer)).status).toBe(403);
  expect((await send(BOSS, 'POST', path, { ...answer, option_id: '9' })).status).toBe(400);
  expect((await send(BOSS, 'POST', path, answer)).body).toMatchObject({ status: 'answered', option_id: '1' });
  expect(await send(BOSS, 'POST', path, answer)).toMatchObject({ status: 409, body: { status: 'conflict' } });
  expect((await send(BOSS, 'GET', '/me/tasks')).body.tasks).toEqual([]);
  expect((await on(EDITOR, 'GET', `reviews/${id}`)).body).toMatchObject({
    status: 'answered',
    answer: { option: '1', label: 'Low', text: 'Liked Low\nDisliked High: Floaty' },
  });
});

it('lets the owner dismiss a question and take that back, and withdraws what a finished ticket still asks', async () => {
  const { on, send } = await setup();
  const ask = async (requestId: string) =>
    (await on(EDITOR, 'POST', 'reviews', { ...ASK, requestId })).body.id as string;
  const status = async (id: string) => (await on(EDITOR, 'GET', `reviews/${id}`)).body.status;
  const waiting = async () => ((await send(BOSS, 'GET', '/me/tasks')).body.tasks as unknown[]).length;
  const first = await ask('a');
  const dismissed = await send(BOSS, 'POST', `/games/${BLOBS}/commands/${first}/dismiss`, { version: 1 });
  expect(dismissed.status).toBe(200);
  expect(await waiting()).toBe(0);
  /* For as long as the owner can undo it, nothing is decided. */
  expect(await status(first)).toBe('open');
  await send(BOSS, 'DELETE', `/games/${BLOBS}/inbox-dismissals/${dismissed.body.id}`);
  expect(await waiting()).toBe(1);
  await send(BOSS, 'POST', `/games/${BLOBS}/commands/${first}/dismiss`, { version: 1 });
  vi.useFakeTimers({ now: Date.now() + 6_000, toFake: ['Date'] });
  try {
    expect(await status(first)).toBe('dismissed');
  } finally {
    vi.useRealTimers();
  }
  const second = await ask('b');
  await on(EDITOR, 'POST', 'claim');
  await on(EDITOR, 'POST', 'finish');
  expect(await waiting()).toBe(0);
  expect(await status(second)).toBe('withdrawn');
  expect(
    (await send(BOSS, 'POST', `/games/${BLOBS}/commands/${second}/answer`, { option_id: '1', version: 1 })).status,
  ).toBe(409);
});

it('refuses pictures on some options only, and pictures somebody else sent', async () => {
  const { on, picture } = await setup();
  const mine = await picture(EDITOR);
  const raise = (options: unknown[], requestId: string) =>
    on(EDITOR, 'POST', 'reviews', { ...ASK, requestId, options });
  expect((await raise([{ label: 'A', picture: mine }, { label: 'B' }], 'a')).body.error).toBe('pictures_incomplete');
  const theirs = await picture(OWNER);
  const both = [
    { label: 'A', picture: mine },
    { label: 'B', picture: theirs },
  ];
  expect((await raise(both, 'b')).status).toBe(422);
  /* The refusal took no picture, and one picture may serve two options. */
  const same = both.map((option) => ({ ...option, picture: mine }));
  expect((await raise(same, 'c')).status).toBe(201);
});
