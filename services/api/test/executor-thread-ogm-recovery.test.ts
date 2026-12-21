import { join } from 'node:path';

import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import type { ExecutorAnswer } from '../src/executor-thread/answer.js';
import { configureExecutorThread } from '../src/executor-thread/inbox-config.js';
import { NOT_DELIVERED } from '../src/executor-thread/ogm-thread.js';
import { configureGameConversation } from '../src/game-conversation/config.js';
import { makeApp, makeDeps } from './helpers.js';
import { element, ids, inboxLines, messages, send, setup } from './executor-thread-ogm-fixture.js';

// #3431 review: what goes wrong around the answer itself. The web shows a send twice if it is listed before its
// receipt, quick sends must be answered in order, and no owner message may be left without a reply or a handoff.
describe('the aiur-off Executor thread around its answers', () => {
  it('lists a message only with its answer, and answers quick sends in order', async () => {
    const gates: ((answer: ExecutorAnswer) => void)[] = [];
    const { deps } = setup(async () => new Promise<ExecutorAnswer>((resolve) => gates.push(resolve)));
    const { app } = await makeApp(deps);
    const first = app.request('/api/v1/me/executor/thread/messages', send({ text: 'one', client_request_id: 'a' }));
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    const second = app.request('/api/v1/me/executor/thread/messages', send({ text: 'two', client_request_id: 'b' }));
    expect(await messages(app)).toEqual([]);
    // The second message waits for the first one's answer before its own model call starts.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(gates).toHaveLength(1);
    gates[0]!({ reply: 'first', handoff: false });
    await first;
    // The second send was answered only after the first, and stays unlisted (with the first's reply after it) until then.
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect((await messages(app)).map(({ text }) => text)).toEqual(['one']);
    gates[1]!({ reply: 'second', handoff: false });
    await second;
    const thread = deps.db.select().from(schema.executorMessages).all();
    expect(thread.map(({ text, replyTo }) => [text, replyTo])).toEqual([
      ['one', null],
      ['two', null],
      ['first', 1],
      ['second', 2],
    ]);
    expect(await messages(app, 1)).toHaveLength(3);
  });

  it('says the Executor was not reached when the inbox cannot be written', async () => {
    const { deps } = setup(async () => ({ reply: 'Noted.', handoff: false }), 'missing-dir/inbox.txt');
    const { app } = await makeApp(deps);
    await app.request(
      '/api/v1/me/executor/thread/messages',
      send({ text: 'this', client_request_id: 'c', context: { element } }),
    );
    expect((await messages(app)).at(-1)?.text).toBe(NOT_DELIVERED);
    expect(deps.db.select().from(schema.executorMessages).all()[0]?.deliveredAt).toBeNull();
  });

  it('past the daily cap the model is skipped and the message goes to the Executor', async () => {
    const { deps, model, inbox } = setup(async (_question, charge) => {
      charge(10);
      return { reply: 'Hello.', handoff: false };
    });
    deps.config.gameConversationDailyTurns = 1;
    const { app } = await makeApp(deps);
    await app.request('/api/v1/me/executor/thread/messages', send({ text: 'hi', client_request_id: 'd1' }));
    await app.request('/api/v1/me/executor/thread/messages', send({ text: 'again', client_request_id: 'd2' }));
    expect(model).toHaveBeenCalledOnce();
    expect(inboxLines(inbox)).toEqual([expect.stringMatching(/ chat 3 again$/u)]);
  });

  it('hands a message a restart left unanswered to the Executor at the next start', async () => {
    const { deps, inbox } = setup();
    deps.db
      .insert(schema.executorMessages)
      .values({
        userId: ids.owner,
        role: 'operator',
        text: 'are you there?',
        contextJson: JSON.stringify({ context: null, line: '[Sent from Open Game Maker: screen /games]' }),
        clientRequestId: 'lost',
        createdAt: new Date().toISOString(),
      })
      .run();
    const { app } = await makeApp(deps);
    await vi.waitFor(async () => expect(await messages(app)).toHaveLength(2));
    expect((await messages(app)).at(-1)?.text).toBe('I passed this on to the Executor.');
    expect(inboxLines(inbox)).toEqual([
      expect.stringMatching(/ chat 1 are you there\? \[Sent from Open Game Maker: screen \/games\]$/u),
    ]);
  });

  it('reads the inbox and the answering backends from the environment', () => {
    const deps = makeDeps();
    configureExecutorThread(deps, { OGM_EXECUTOR_INBOX: join('/var/ogm', 'inbox.txt') });
    expect(deps.config.executorInbox).toBe('/var/ogm/inbox.txt');
    configureGameConversation(deps, { OGM_GAME_CONVERSATION: 'on', OGM_GAME_CONVERSATION_BACKENDS: 'claude' });
    expect(deps.executorConversation).toBeDefined();
    const off = makeDeps();
    configureGameConversation(off, { OGM_GAME_CONVERSATION: 'off' });
    expect(off.executorConversation).toBeUndefined();
  });
});
