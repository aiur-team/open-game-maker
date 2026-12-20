import type { AiurClient } from '@ogm/aiur-client';
import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import type { VoiceTarget } from '../../src/voice/briefing-push.js';
import { isSpokenQuestion } from '../../src/voice/spoken-question.js';
import { ids, NOW } from '../budget/fixture.js';
import { worked } from './access-fixture.js';
import { makeApp } from '../helpers.js';

const SECRET = 'voice-internal-secret-for-tests';
const build: VoiceTarget = {
  kind: 'build',
  game_id: ids.game,
  job_id: ids.running,
  ticket: '7',
  creator_id: ids.creator,
};
const ref: WorkRef = { repo: 'owner/game', issue: 7 };

async function setup(backend: 'work' | 'aiur' = 'work') {
  const deps = worked();
  deps.config.voiceInternalSecret = SECRET;
  deps.db
    .update(schema.jobs)
    .set({ aiurRepo: ref.repo, aiurIssueNumber: ref.issue })
    .where(eq(schema.jobs.id, ids.running))
    .run();
  if (backend === 'work')
    deps.db
      .insert(schema.workEvents)
      .values({ ...ref, kind: 'ticket.queued', at: NOW.toISOString(), detail: '{}' })
      .run();
  const aiurMessage = vi.fn().mockResolvedValue({ request_id: 'message-one' });
  deps.aiurClientForGame = async () => ({ message: aiurMessage }) as unknown as AiurClient;
  const runner = {
    file: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
    read: vi.fn(),
    message: vi.fn(async (to: WorkRef, _text: string, key: string) => ({
      ref: to,
      key,
      generation: 1,
      applied: true,
      at: NOW,
    })),
  } satisfies WorkRunner;
  deps.registry.workRunner = runner;
  const { app } = await makeApp(deps);
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': SECRET },
      body: JSON.stringify(body),
    });
  const instruct = (target: VoiceTarget, text: string, key = 'voice-one') =>
    post('/internal/voice/instruct', { target, text, idempotency_key: key, kind: 'instruct' });
  const say = (target: VoiceTarget, text: string, turn = 'turn-one') =>
    post('/internal/voice/transcript', { target, conversation_id: 'call-one', turn_id: turn, actor: 'creator', text });
  return { deps, runner, aiurMessage, instruct, say };
}

describe('voice instructions without aiur', () => {
  // A spoken instruction during a Talk call on running app-filed work lands on its ticket (#3432).
  it('delivers a build instruction on app-filed work through the runner once, with a stable key', async () => {
    const { deps, runner, aiurMessage, instruct } = await setup();
    expect(await (await instruct(build, 'Make the door red')).json()).toMatchObject({ status: 'delivered' });
    expect(await (await instruct(build, 'Make the door red')).json()).toMatchObject({ status: 'delivered' });
    expect(runner.message).toHaveBeenCalledExactlyOnceWith(ref, 'Make the door red', expect.stringMatching(/^m_/));
    expect(aiurMessage).not.toHaveBeenCalled();
    expect(listSince(deps.sqlite, ids.running, 0)).toEqual([
      expect.objectContaining({ actor: 'creator', text: 'Make the door red', mirrorState: 'sent' }),
    ]);
  });

  it('reports a build instruction failed, and shows nothing sent, when the runner cannot post', async () => {
    const { deps, runner, instruct } = await setup();
    runner.message.mockRejectedValueOnce(new Error('github down'));
    expect(await (await instruct(build, 'Make the door red')).json()).toMatchObject({ status: 'failed' });
    expect(listSince(deps.sqlite, ids.running, 0)).toEqual([]);
  });

  // The Executor's repro: aiur answered `outcome: unknown` and the instruction still read as delivered and sent.
  it('never reports an aiur instruction with an unknown outcome as delivered', async () => {
    const { deps, aiurMessage, instruct } = await setup('aiur');
    aiurMessage.mockResolvedValueOnce({ request_id: 'r', warning: 'outcome_unknown' });
    expect(await (await instruct(build, 'Make the door red')).json()).toMatchObject({ status: 'failed' });
    expect(listSince(deps.sqlite, ids.running, 0)).toEqual([]);
    expect(await (await instruct(build, 'Make the door red')).json()).toMatchObject({ status: 'delivered' });
  });
});

describe('opening turn of a voice edit call', () => {
  const edit = (session: string): VoiceTarget => ({
    kind: 'edit',
    game_id: ids.game,
    creator_id: ids.creator,
    session_id: `29000000-0000-4000-8000-00000000000${session}`,
  });
  const editJobs = (deps: Awaited<ReturnType<typeof setup>>['deps']) =>
    deps.db
      .select()
      .from(schema.jobs)
      .all()
      .filter((job) => job.idempotencyKey?.startsWith('voice-edit:'));

  // The Executor's repro: "What is the goal of this game?" as the first words of an edit call created a job.
  it('creates no job for a spoken question', async () => {
    const { deps, say } = await setup();
    const response = await say(edit('1'), 'What is the goal of this game?');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ inserted: false });
    expect(editJobs(deps)).toEqual([]);
  });

  it('creates exactly one job for one explicit edit, retried', async () => {
    const { deps, say } = await setup();
    await say(edit('2'), 'Make the bridge wider');
    await say(edit('2'), 'Make the bridge wider');
    expect(editJobs(deps)).toHaveLength(1);
  });

  it('tells questions from requests, polite requests included', () => {
    for (const question of [
      'What is the goal of this game?',
      'how do I jump',
      'Okay, so why is the sky green',
      'Could you tell me what the boss does?',
      'Is the bridge finished',
      'Do I need the key?',
    ])
      expect(isSpokenQuestion(question), question).toBe(true);
    for (const request of [
      'Make the bridge wider',
      'Can you make the jump higher?',
      'Please add a red door',
      'hey, add coins',
      // Review #9: an opening "do" or "don't" is an instruction unless the turn asks with a question mark.
      "Don't make the enemies so fast",
      'Do add coins',
    ])
      expect(isSpokenQuestion(request), request).toBe(false);
  });
});
