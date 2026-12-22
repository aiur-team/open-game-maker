import { createWorkEventLog } from '@ogm/builder';
import type { JobState, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import { listSince } from '../src/build-chat/store.js';
import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { APOLOGY } from '../src/game-conversation/headless.js';
import { beginTurn } from '../src/game-conversation/store.js';
import { resumeTaskAnswers, STOP_FAILED_TEXT, TASK_LIMIT_TEXT } from '../src/game-conversation/task-turns.js';
import { ids, insertJob, NOW, plan } from './budget/fixture.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const job = 'j_18000000-0000-4000-8000-000000000002';
const ticket = { repo: 'example/games', issue: 42 };
const question = 'Just a question, change nothing: what is this game called?';

/** `parked`: a ticket that waits behind another one, with no worker of its own yet. */
type Filing = 'unfiled' | 'parked' | 'filed';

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
  const filed = filing === 'unfiled' ? {} : { aiurRepo: ticket.repo, aiurIssueNumber: ticket.issue };
  insertJob(deps, { id: job, state, ...filed });
  const runner = {
    message: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue({ applied: true }),
    history: vi.fn().mockResolvedValue([{ id: '1', at: NOW.toISOString(), kind: 'step', text: 'Changed the trail' }]),
  };
  deps.registry.workRunner = runner as unknown as WorkRunner;
  if (filing === 'filed') createWorkEventLog(deps.db).record(ticket, 'ticket.queued', { key: 'intake-42' });
  installUsers(deps, [
    { kind: 'user', userId: ids.creator, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: ids.admin, platformRole: 'admin', capability: 'creator', email: 'admin@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const send = async (text: string, user = ids.creator) => {
    const response = await app.request(`/api/v1/jobs/${job}/chat`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as Record<string, unknown>;
  };
  const chat = () => listSince(deps.sqlite, job, 0).map(({ actor, text }) => [actor, text]);
  const jobs = () => deps.db.select({ state: schema.jobs.state }).from(schema.jobs).all();
  return { deps, runner, send, chat, jobs };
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

it('stops a running task when its owner asks, and says so when it could not', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { runner, send, chat, jobs } = await setup(answer, 'running', 'filed');
  runner.cancel.mockRejectedValueOnce(new Error('GitHub is down'));
  await send('Stop this, please.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', STOP_FAILED_TEXT]));
  expect(jobs()).toEqual([{ state: 'running' }]);
  await send('Stop it.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', 'Stopping it.']));
  expect(jobs()).toEqual([{ state: 'cancelled' }]);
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

it('never says it stopped a task the chat cannot stop', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { send, chat, jobs } = await setup(answer, 'queued', 'parked');
  await send('Stop this, please.');
  await vi.waitFor(() => expect(chat().at(-1)).toEqual(['agent', STOP_FAILED_TEXT]));
  expect(answer.mock.calls[0]![0]).not.toHaveProperty('running');
  expect(jobs()).toEqual([{ state: 'queued' }]);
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

it('leaves a message from anyone but the owner to the worker', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { send, chat } = await setup(answer);
  expect(await send(question, ids.admin)).not.toHaveProperty('answering');
  expect(chat()).toEqual([['creator', question]]);
  expect(answer).not.toHaveBeenCalled();
});

it('answers after a restart what the previous process left without a reply', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'It is called Firefly Night.' });
  const { deps, chat } = await setup(answer);
  const thread = { gameId: ids.game, userId: ids.creator, scope: `task:${job}` };
  beginTurn(deps.db, thread, 'm_asked-before-the-restart', question);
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
it('survives an answer it cannot store', async () => {
  const { deps, send } = await setup(vi.fn().mockResolvedValue({ reply: 'It is called Firefly Night.' }));
  deps.sqlite.exec(`CREATE TRIGGER refuse BEFORE INSERT ON build_chat_messages WHEN new.actor = 'agent'
    BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await send(question);
  await vi.waitFor(() => expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'task-answer-failed' })));
});
