import { renderIssue } from '@ogm/builder';
import { JobPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { insertChatRow } from '../src/build-chat/store.js';
import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { ids, insertJob, NOW, plan } from './budget/fixture.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const first = 'j_18000000-0000-4000-8000-000000000002';
const second = 'j_18000000-0000-4000-8000-000000000003';
const otherGame = 'g_18000000-0000-4000-8000-000000000004';
const question = 'just a question, do not retry or change anything. Why did this task fail?';
const failure = 'The game repository is not provisioned.';
const base = `/api/v1/games/${ids.game}/conversation`;
const editPath = `${base}/messages?branch=main`;
const taskPath = (job = first, branch = 'main') => `${base}/messages?branch=${branch}&job=${job}`;

const proposal = {
  kind: 'feature',
  complexity: 1,
  plan: { ...plan, title: 'New camp', summary: 'Add a replacement camp.' },
} as const;

async function setup(answer: GameConversationAdapter['answer']) {
  const deps = makeDeps();
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = { answer };
  for (const id of [ids.game, otherGame])
    deps.db
      .insert(schema.games)
      .values({
        id,
        ownerId: ids.creator,
        title: 'Example',
        slug: id === ids.game ? 'forest' : 'other',
        githubOwner: 'example',
        githubRepo: 'games',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: NOW.toISOString(),
      })
      .run();
  insertJob(deps, {
    id: first,
    state: 'failed',
    terminalAt: NOW.toISOString(),
    releasedAt: NOW.toISOString(),
    failureReasons: JSON.stringify([failure]),
  });
  insertJob(deps, { id: second, state: 'done', terminalAt: NOW.toISOString(), releasedAt: NOW.toISOString() });
  installUsers(deps, [
    { kind: 'user', userId: ids.creator, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: ids.admin, platformRole: 'admin', capability: 'creator', email: 'admin@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const send = (path: string, requestId: string, message: string, attachments?: string[], user = ids.creator) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ requestId, message, ...(attachments ? { attachments } : {}) }),
    });
  const read = (path: string, user = ids.creator) => app.request(path, { headers: asUser(user) });
  return { deps, app, send, read };
}

it('answers a terminal task question from its own failure evidence and history with no extra work', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'It failed because the game repository is not provisioned.' });
  const { deps, send, read } = await setup(answer);
  insertChatRow(deps.sqlite, { jobId: first, actor: 'creator', kind: 'text', text: 'Old request: Add a camp.' });
  insertChatRow(deps.sqlite, { jobId: first, actor: 'agent', kind: 'text', text: 'Could not start work.' });
  insertChatRow(deps.sqlite, { jobId: first, actor: 'system', kind: 'text', text: 'Internal system instructions.' });
  insertChatRow(deps.sqlite, { jobId: second, actor: 'agent', kind: 'text', text: 'Unrelated task.' });

  const response = await send(taskPath(), 'same-request', question);
  expect(response.status).toBe(200);
  const turn = await response.json();
  expect(turn).toMatchObject({
    message: question,
    reply: expect.stringContaining('repository'),
    jobId: null,
    proposal: null,
  });
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      scope: { kind: 'edit', branch: 'main' },
      task: {
        title: plan.title,
        summary: plan.summary,
        state: 'failed',
        failureReasons: [failure],
        history: [
          { actor: 'creator', text: 'Old request: Add a camp.' },
          { actor: 'agent', text: 'Could not start work.' },
        ],
      },
      recent: [],
    }),
  );
  expect(await (await send(taskPath(), 'same-request', question)).json()).toEqual(turn);
  expect(answer).toHaveBeenCalledOnce();
  expect(await (await read(taskPath())).json()).toMatchObject({ messages: [turn] });
  expect(await (await read(taskPath(second))).json()).toMatchObject({ messages: [] });
  expect(await (await read(editPath)).json()).toMatchObject({ messages: [] });
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ scope: `job:${first}` }]);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(2);
  expect(deps.db.select().from(schema.jobTickets).all()).toEqual([]);
});

it('starts a single explicit follow-up and directs stop only at that task thread’s own new job', async () => {
  const answer = vi
    .fn()
    .mockResolvedValueOnce({ reply: 'Nothing is running.', stop: true })
    .mockResolvedValueOnce({ reply: 'On it: rebuilding the camp.', proposal })
    .mockResolvedValueOnce({ reply: 'Stopping it.', stop: true, proposal });
  const { deps, send, read } = await setup(answer);
  const idle = await (await send(taskPath(), 'idle', 'stop')).json();
  expect(idle).toMatchObject({ stopJobId: null, jobId: null });
  const requested = await send(taskPath(), 'change', 'Please rebuild the camp.');
  expect(requested.status).toBe(200);
  const turn = await requested.json();
  expect(turn).toMatchObject({ proposal, jobId: expect.any(String) });
  expect(await (await send(taskPath(), 'change', 'Please rebuild the camp.')).json()).toEqual(turn);
  const jobs = deps.db.select().from(schema.jobs).all();
  expect(jobs).toHaveLength(3);
  expect(jobs.find(({ id }) => id === turn.jobId)).toMatchObject({
    idempotencyKey: `chat:${turn.id}`,
    gameId: ids.game,
  });
  const stopped = await (await send(taskPath(), 'stop', 'never mind')).json();
  expect(stopped).toMatchObject({ stopJobId: turn.jobId, jobId: null, proposal: null });
  expect(answer.mock.calls[2]?.[0]).toMatchObject({ running: proposal.plan.title });
  expect(await (await read(taskPath())).json()).toMatchObject({ messages: [idle, turn, stopped] });
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(3);
});

it('rejects active, cross-game and wrong-branch tasks and keeps task history owner-only', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { deps, send, read } = await setup(answer);
  const active = 'j_active';
  const foreign = 'j_foreign';
  insertJob(deps, { id: active });
  insertJob(deps, { id: foreign, gameId: otherGame, state: 'done' });
  deps.db
    .insert(schema.branches)
    .values({
      id: 'side-id',
      gameId: ids.game,
      name: 'side',
      gitRef: 'side',
      status: 'active',
      createdBy: ids.creator,
      createdAt: NOW.toISOString(),
    })
    .run();
  for (const [path, status] of [
    [taskPath(active), 409],
    [taskPath(foreign), 404],
    [taskPath(first, 'side-id'), 404],
    [`${base}/messages?job=${first}`, 400],
  ] as const) {
    expect((await read(path)).status).toBe(status);
    expect((await send(path, 'refused', question)).status).toBe(status);
  }
  expect((await read(taskPath(), ids.admin)).status).toBe(403);
  expect((await send(taskPath(), 'forbidden', question, undefined, ids.admin)).status).toBe(403);
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);
});

it('canonicalizes main aliases and refuses proposals from a finished non-main task', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'On it.', proposal });
  const { deps, send, read } = await setup(answer);
  deps.db
    .insert(schema.branches)
    .values(
      [
        { id: 'main-id', name: 'main', gitRef: 'main' },
        { id: 'side-id', name: 'side', gitRef: 'side' },
      ].map((branch) => ({
        ...branch,
        gameId: ids.game,
        status: 'active' as const,
        createdBy: ids.creator,
        createdAt: NOW.toISOString(),
      })),
    )
    .run();
  deps.db.update(schema.jobs).set({ branchId: 'side-id' }).where(eq(schema.jobs.id, second)).run();
  const main = await (await send(taskPath(first, 'main-id'), 'main', 'Make the camp wider.')).json();
  expect(main.jobId).toEqual(expect.any(String));
  expect(await (await read(taskPath())).json()).toMatchObject({ messages: [main] });
  const side = await (await send(taskPath(second, 'side-id'), 'other', 'Make the camp wider.')).json();
  expect(side).toMatchObject({ jobId: null, proposal: null });
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(3);
});

it('binds an image to the selected finished task and never to another task or editor thread', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'I see the screenshot.' });
  const { app, deps, send, read } = await setup(answer);
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const uploaded = await app.request(`${base}/uploads?branch=main&job=${first}`, {
    method: 'POST',
    headers: { ...asUser(ids.creator), 'content-type': 'image/png', 'x-file-name': 'proof.png' },
    body: image,
  });
  expect(uploaded.status).toBe(201);
  const attachment = await uploaded.json();
  expect((await send(taskPath(second), 'cross-task', question, [attachment.id])).status).toBe(422);
  expect((await send(editPath, 'editor', question, [attachment.id])).status).toBe(422);
  const response = await send(taskPath(), 'with-image', question, [attachment.id]);
  expect(response.status).toBe(200);
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      images: [expect.objectContaining({ name: 'proof.png', mime: 'image/webp' })],
    }),
  );
  expect(await (await read(taskPath())).json()).toMatchObject({ messages: [{ attachments: [{ id: attachment.id }] }] });
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(2);
});

it('answers a task on its deleted version but cannot start work or open the editor there', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'That version is no longer available.', proposal });
  const { deps, send, read } = await setup(answer);
  deps.db
    .update(schema.jobs)
    .set({ branchId: 'deleted-id', failureReasons: 'invalid json' })
    .where(eq(schema.jobs.id, first))
    .run();
  expect((await read(taskPath())).status).toBe(404);
  const response = await send(taskPath(first, 'deleted-id'), 'old-version', question);
  expect(response.status).toBe(200);
  const turn = await response.json();
  expect(turn).toMatchObject({ proposal: null, jobId: null });
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      scope: { kind: 'edit', branch: 'deleted-id' },
      task: expect.objectContaining({ failureReasons: [] }),
    }),
  );
  expect(await (await read(taskPath(first, 'deleted-id'))).json()).toMatchObject({ messages: [turn] });
  expect((await read(`${base}/messages?branch=deleted-id`)).status).toBe(404);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(2);
});

it('rechecks game ownership and task scope before settling a model proposal', async () => {
  let finish!: (value: { reply: string; proposal: typeof proposal }) => void;
  const answer = vi.fn().mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  const { deps, send } = await setup(answer);
  const pending = send(taskPath(), 'change', 'Make the camp wider.');
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  deps.db.update(schema.games).set({ ownerId: ids.admin }).where(eq(schema.games.id, ids.game)).run();
  finish({ reply: 'On it.', proposal });
  expect((await pending).status).toBe(403);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(2);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ reply: null, jobId: null }]);
});

it('gives the task what was attached and open, by id, and not a word of the message', async () => {
  const guessed = { ...proposal, plan: { ...proposal.plan, targetScene: 'scene-9' } };
  const { deps, app } = await setup(async () => ({ reply: 'On it.', proposal: guessed }));
  const assets = ['map/crypt/gravestone-cross', 't1:some-pack/gate@5.0', 'maker@example.test', 'Grandma Ilse'];
  const message = `Asset IDs: ${JSON.stringify(assets)}\nAsset names: ["Gravestone"]\n\nMake this as tall as Grandma Ilse`;
  const sent = await app.request(editPath, {
    method: 'POST',
    headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'attached', message, view: { scene: 'scene-1', panel: 'map/crypt' } }),
  });
  expect(sent.status).toBe(200);
  const { jobId } = (await sent.json()) as { jobId: string };
  const job = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get()!;
  const plan = JobPlan.parse(JSON.parse(job.plan));
  const ticket = plan.tickets[0]!;
  const { body } = renderIssue({ jobId, complexity: 1, plan, ticket, blockedBy: [], shippedSkills: [] });
  expect(body).toContain(
    '- attached: `map/crypt/gravestone-cross`\n- attached: `t1:some-pack/gate@5.0`\n- open scene: `scene-1`\n- open panel: `map/crypt`',
  );
  expect(body + JSON.stringify(job)).not.toMatch(/Grandma|Gravestone|maker@|scene-9/u);
});
