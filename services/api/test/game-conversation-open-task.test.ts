import { createWorkEventLog, withJobDispatchLock } from '@ogm/builder';
import type { JobState, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { setAllowedRole } from '../src/auth/allow-list.js';
import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import { listSince } from '../src/build-chat/store.js';
import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { APOLOGY } from '../src/game-conversation/headless.js';
import { beginTurn } from '../src/game-conversation/store.js';
import {
  resumeTaskAnswers,
  STOP_FAILED_TEXT,
  STOP_LATE_TEXT,
  TASK_LIMIT_TEXT,
} from '../src/game-conversation/task-turns.js';
import { ids, insertJob, NOW, plan } from './budget/fixture.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const job = 'j_18000000-0000-4000-8000-000000000002';
const ticket = { repo: 'example/games', issue: 42 };
const question = 'Just a question, change nothing: what is this game called?';

/** `parked`: a ticket that waits behind another one, with no worker of its own yet. `planned`: one of a plan's own. */
type Filing = 'unfiled' | 'planned' | 'parked' | 'filed';

async function setup(
  answer: GameConversationAdapter['answer'],
  state: JobState = 'queued',
  filing: Filing = 'unfiled',
) {
  const deps = makeDeps();
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = { answer };
  deps.registry.chatJobs = createChatJobDirectory(deps.db);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.creator,
      title: 'Firefly Night',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW.toISOString(),
    })
    .run();
  const filed = { aiurRepo: ticket.repo, aiurIssueNumber: ticket.issue };
  const planned = { idempotencyKey: `planner:${ids.running}:trail` };
  const fields = { unfiled: {}, planned, parked: filed, filed: { ...filed, backend: 'github' as const } }[filing];
  insertJob(deps, { id: job, state, ...fields });
  const runner = {
    message: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue({ applied: true }),
    history: vi.fn().mockResolvedValue([{ id: '1', at: NOW.toISOString(), kind: 'step', text: 'Changed the trail' }]),
  };
  deps.registry.workRunner = runner as unknown as WorkRunner;
  if (filing === 'filed') createWorkEventLog(deps.db).record(ticket, 'ticket.queued', { key: 'intake-42' });
  const users: TestUser[] = [
    { kind: 'user', userId: ids.creator, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: ids.admin, platformRole: 'admin', capability: 'creator', email: 'admin@example.test' },
  ];
  installUsers(deps, users);
  seedAccounts(deps, users);
  const { app } = await makeApp(deps);
  const post = (body: object, headers: Record<string, string> = asUser(ids.creator)) =>
    app.request(`/api/v1/jobs/${job}/chat`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const send = async (text: string, user = ids.creator) => {
    const response = await post({ text }, asUser(user));
    expect(response.status).toBe(201);
    return (await response.json()) as Record<string, unknown>;
  };
  const chat = () => listSince(deps.sqlite, job, 0).map(({ actor, text }) => [actor, text]);
  const jobs = () => deps.db.select({ state: schema.jobs.state }).from(schema.jobs).all();
  return { app, deps, runner, post, send, chat, jobs };
}

it('answers a question on a task nobody has started, in its own chat, and starts nothing', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'It is called Firefly Night.' });
  const { deps, send, chat, jobs } = await setup(answer);
  const { answering } = await send(question);
  await vi.waitFor(() =>
    expect(chat()).toEqual([
      ['creator', question],
      ['agent', 'It is called Firefly Night.'],
    ]),
  );
  expect(listSince(deps.sqlite, job, 0)[1]!.id).toBe(answering);
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      message: question,
      task: expect.objectContaining({ title: plan.title, state: 'queued' }),
    }),
  );
  expect(jobs()).toEqual([{ state: 'queued' }]);
  // The words also wait for the worker that starts later.
  expect(listSince(deps.sqlite, job, 0)[0]).toMatchObject({ mirrorState: 'pending' });
});

it('still hands the message to a running worker, and answers from what it did last', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'I have passed that on.' });
  const { runner, send, chat } = await setup(answer, 'running', 'filed');
  const { id } = await send('Make the trail wider.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'I have passed that on.']));
  await vi.waitFor(() => expect(runner.message).toHaveBeenCalledExactlyOnceWith(ticket, 'Make the trail wider.', id));
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      running: plan.title,
      task: expect.objectContaining({ state: 'running', latestSteps: ['Changed the trail'] }),
    }),
  );
});

// The steps are the owner's alone (#3518), and everyone who may edit the game reads this chat.
it('answers without the worker’s steps in a game that others may edit', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'An agent has started on it.' });
  const { deps, send, chat } = await setup(answer, 'running', 'filed');
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: 'editor@example.test', access: 'edit', updatedBy: 'test', updatedAt: 'now' })
    .run();
  await send('How is it going?');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'An agent has started on it.']));
  expect(answer.mock.calls[0]![0].task).toMatchObject({ state: 'running' });
  expect(answer.mock.calls[0]![0].task).not.toHaveProperty('latestSteps');
});

it('shows the model a picture sent without words, and says when it cannot see a file', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'I see it.' });
  const { app, post, chat } = await setup(answer);
  const attach = async (type: string, body: BodyInit) => {
    const headers = { ...asUser(ids.creator), 'content-type': type };
    const response = await app.request(`/api/v1/jobs/${job}/chat/attachments`, { method: 'POST', headers, body });
    return ((await response.json()) as { id: string }).id;
  };
  const picture = sharp({ create: { width: 4, height: 3, channels: 3, background: 'red' } }).png();
  await post({ attachments: [await attach('image/png', new Uint8Array(await picture.toBuffer()))] });
  await post({ attachments: [await attach('text/markdown', '# Trail')] });
  // A long paste arrives as a file too, next to the words typed with it.
  await post({ text: 'Here are my rules:', attachments: [await attach('text/plain', 'Fireflies glow.')] });
  await vi.waitFor(() => expect(chat().filter(([actor]) => actor === 'agent')).toHaveLength(3));
  const [seen, unseen, pasted] = answer.mock.calls.map(([input]) => input);
  expect(seen).toMatchObject({ message: '', images: [{ mime: 'image/webp', bytes: expect.any(Uint8Array) }] });
  expect(unseen).toMatchObject({ message: '(sent a file you cannot see)' });
  expect(unseen).not.toHaveProperty('images');
  expect(pasted).toMatchObject({ message: 'Here are my rules:\n(sent a file you cannot see)' });
});

// Asked together, the second would spend its own time waiting for the first and get an apology.
it('answers quick messages one at a time, each knowing the answer before it', async () => {
  const first = Promise.withResolvers<{ reply: string }>();
  const answer = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ reply: 'Blue it is.' });
  const { send, chat } = await setup(answer);
  await send('Can it glow?');
  await send('In blue?');
  await vi.waitFor(() => expect(answer).toHaveBeenCalled());
  expect(answer).toHaveBeenCalledOnce();
  first.resolve({ reply: 'It can glow.' });
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'Blue it is.']));
  expect(answer.mock.calls[1]![0].recent).toEqual([{ message: 'Can it glow?', reply: 'It can glow.' }]);
});

// The app shows the unfinished task's chat until its next check of the task, up to half a minute later.
it('answers a message sent as the task ends, and starts nothing', async () => {
  const proposal = { kind: 'feature', complexity: 1, plan };
  const answer = vi.fn().mockResolvedValue({ reply: 'That task has ended. Ask again here.', proposal });
  const { send, chat, jobs } = await setup(answer, 'done', 'filed');
  await send('Make the trail wider.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'That task has ended. Ask again here.']));
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ replyOnly: true, task: expect.objectContaining({ state: 'done' }) }),
  );
  expect(jobs()).toEqual([{ state: 'done' }]);
});

it('stops a running task when its owner asks, and says so when it could not', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { deps, runner, send, chat, jobs } = await setup(answer, 'running', 'filed');
  runner.cancel.mockRejectedValueOnce(new Error('GitHub is down'));
  await send('Stop this, please.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', STOP_FAILED_TEXT]));
  expect(jobs()).toEqual([{ state: 'running' }]);
  expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'task-stop-failed', jobId: job }));
  await send('Stop it.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'Stopping it.']));
  expect(jobs()).toEqual([{ state: 'cancelled' }]);
});

// #3682
it('says that a stop came too late once the change is merged', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { runner, send, chat, jobs } = await setup(answer, 'running', 'filed');
  runner.cancel.mockResolvedValueOnce({ applied: false });
  const pr = { number: 50, merged: true };
  Object.assign(runner, { read: async () => ({ state: 'closed', outcome: 'delivered', pr }) });
  await send('Stop this, please.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', STOP_LATE_TEXT]));
  expect(jobs()).toEqual([{ state: 'running' }]);
});

it('drops a task that is not filed yet when its owner says never mind, twice if need be', async () => {
  const thinking = Promise.withResolvers<void>();
  const answer = vi.fn(() => thinking.promise.then(() => ({ reply: 'Dropped it.', stop: true })));
  const { runner, send, chat, jobs } = await setup(answer);
  await send('Never mind.');
  await send('Never mind!');
  expect(answer).toHaveBeenCalledWith(expect.objectContaining({ running: plan.title }));
  thinking.resolve();
  // The second one finds the task already dropped, which is what it asked for.
  await vi.waitFor(() => expect(chat().filter(([actor]) => actor === 'agent')).toHaveLength(2));
  expect(chat().slice(2)).toEqual([
    ['agent', 'Dropped it.'],
    ['agent', 'Dropped it.'],
  ]);
  expect(jobs()).toEqual([{ state: 'cancelled' }]);
  expect(runner.cancel).not.toHaveBeenCalled();
});

it('closes the ticket of a task that was being filed when its owner said stop', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { deps, runner, send, chat, jobs } = await setup(answer, 'admitted');
  const filed = Promise.withResolvers<void>();
  const filing = withJobDispatchLock(job, () => filed.promise);
  await send('Stop this, please.');
  await vi.waitFor(() => expect(answer).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  createWorkEventLog(deps.db).record(ticket, 'ticket.queued', { key: 'intake-42' });
  const filedJob = { state: 'filed', backend: 'github', aiurRepo: ticket.repo, aiurIssueNumber: ticket.issue } as const;
  deps.db.update(schema.jobs).set(filedJob).run();
  filed.resolve();
  await filing;
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'Stopping it.']));
  expect(runner.cancel).toHaveBeenCalledExactlyOnceWith(ticket, expect.any(String), `cancel-${job}`);
  expect(jobs()).toEqual([{ state: 'cancelled' }]);
});

// A plan's own ticket may already be on GitHub without its job saying so: dropping the job would leave it for an agent.
it.each(['parked', 'planned'] as const)(
  'never says it stopped a %s task, which the chat cannot stop',
  async (filing) => {
    const answer = vi.fn().mockResolvedValue({ reply: 'Stopping it.', stop: true });
    const { send, chat, jobs } = await setup(answer, 'queued', filing);
    await send('Stop this, please.');
    await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', STOP_FAILED_TEXT]));
    expect(answer.mock.calls[0]![0]).not.toHaveProperty('running');
    expect(jobs()).toEqual([{ state: 'queued' }]);
  },
);

it('stops nothing for someone who gave the game away before the answer came', async () => {
  const thinking = Promise.withResolvers<{ reply: string; stop: true }>();
  const answer = vi.fn(() => thinking.promise);
  const { deps, runner, send, chat } = await setup(answer, 'running', 'filed');
  await send('Stop this, please.');
  await vi.waitFor(() => expect(answer).toHaveBeenCalled());
  deps.db.update(schema.games).set({ ownerId: ids.admin }).run();
  thinking.resolve({ reply: 'Stopping it.', stop: true });
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', STOP_FAILED_TEXT]));
  expect(runner.cancel).not.toHaveBeenCalled();
});

it('says so when no answer could be made or the day’s answers are used up', async () => {
  const answer = vi.fn().mockRejectedValue(new Error('every backend refused'));
  const { deps, send, chat } = await setup(answer);
  deps.config.gameConversationDailyTurns = 1;
  await send(question);
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', APOLOGY]));
  await send(question);
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', TASK_LIMIT_TEXT]));
  expect(answer).toHaveBeenCalledOnce();
});

it.each([
  ['the instance’s owner', ids.creator],
  ['an admin', ids.admin],
])('never runs out of answers for %s, and lets a page that sends by itself wait', async (_name, user) => {
  const { deps, post, send, chat } = await setup(vi.fn().mockResolvedValue({ reply: 'Yes.' }));
  Object.assign(deps.config, { instanceOwnerId: ids.creator, gameConversationDailyTurns: 1 });
  deps.db.update(schema.games).set({ ownerId: user }).run();
  for (let sent = 0; sent < 20; sent += 1) await send(`m${sent}`, user);
  const refused = await post({ text: 'm20' }, asUser(user));
  expect(refused.status).toBe(429);
  expect(await refused.json()).toEqual({ error: 'rate_limited', details: { resetsAt: expect.any(String) } });
  const said = (actor: string) => chat().filter(([by]) => by === actor);
  await vi.waitFor(() => expect(said('agent')).toEqual(Array(20).fill(['agent', 'Yes.'])));
  expect(said('creator')).toHaveLength(20);
});

it('leaves a message from anyone but the owner or an administrator to the worker', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { deps, send, chat } = await setup(answer);
  setAllowedRole(deps.db, 'admin@example.test', 'maker');
  expect(await send(question, ids.admin)).not.toHaveProperty('answering');
  expect(chat()).toEqual([['creator', question]]);
  expect(answer).not.toHaveBeenCalled();
});

// Playing never spends model time. Refusing the message would also close New Game's chat where one origin serves the app
// and its games.
it('leaves a message sent from a game’s own page to the worker', async () => {
  const answer = vi.fn();
  const { deps, post, chat } = await setup(answer);
  const response = await post({ text: question }, { ...asUser(ids.creator), origin: deps.config.gamesOrigin });
  expect(response.status).toBe(201);
  expect(await response.json()).not.toHaveProperty('answering');
  expect(chat()).toEqual([['creator', question]]);
  expect(answer).not.toHaveBeenCalled();
});

it('answers after a restart what the previous process left without a reply', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'It is called Firefly Night.' });
  const { deps, chat } = await setup(answer);
  const thread = { gameId: ids.game, userId: ids.creator, scope: `task:${job}` };
  beginTurn(deps.db, thread, 'm_asked-before-the-restart', question);
  // Whoever was an administrator, or owned the game before, gets nothing more from it.
  setAllowedRole(deps.db, 'admin@example.test', 'maker');
  beginTurn(deps.db, { ...thread, userId: ids.admin }, 'm_asked-by-a-former-owner', question);
  deps.db
    .update(schema.gameConversationTurns)
    .set({ answerClaim: `previous-process ${new Date().toISOString()}` })
    .run();
  resumeTaskAnswers(deps);
  await vi.waitFor(() => expect(chat()).toEqual([['agent', 'It is called Firefly Night.']]));
  resumeTaskAnswers(deps);
  expect(answer).toHaveBeenCalledOnce();
});

// Nobody waits for these answers, and an error that nobody catches ends the API process.
it('survives an answer it cannot store, and gives it after the next start', async () => {
  const { deps, send, chat } = await setup(vi.fn().mockResolvedValue({ reply: 'It is called Firefly Night.' }));
  deps.sqlite.exec(`CREATE TRIGGER refuse BEFORE INSERT ON build_chat_messages WHEN new.actor = 'agent'
    BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await send(question);
  await vi.waitFor(() => expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'task-answer-failed' })));
  deps.sqlite.exec('DROP TRIGGER refuse');
  resumeTaskAnswers(deps);
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'It is called Firefly Night.']));
});
