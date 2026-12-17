import { CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER, decisionKeyMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { insertChatRow, findCommand, parseCommand } from '../../src/build-chat/store.js';
import { answerRound, getRound, postRound } from '../../src/review-rounds/store.js';
import { answerVoiceCommand } from '../../src/voice/command-answer.js';
import { reconcileReviewDeliveries } from '../../src/commands/review-delivery.js';
import { ids, NOW } from '../budget/fixture.js';
import { asUser, makeApp } from '../helpers.js';
import { worked } from './access-fixture.js';

const id = 'dec_0000000000000001';
const options = [
  { id: 'approved', label: 'Looks right' },
  { id: 'needs_work', label: 'Needs work' },
];
const target = { kind: 'build' as const, game_id: ids.game, job_id: ids.running, ticket: '7', creator_id: ids.creator };

function seedVoiceJob(deps: ReturnType<typeof worked>, chat: boolean) {
  deps.config.instanceOwnerId = ids.creator;
  deps.db.update(schema.games).set({ slug: 'owner-game', githubOwner: 'owner', githubRepo: 'game' }).run();
  deps.db
    .update(schema.jobs)
    .set({ aiurRepo: 'owner/game', aiurIssueNumber: 7 })
    .where(eq(schema.jobs.id, ids.running))
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'owner-game',
      repo: 'owner/game',
      checkoutPath: '/tmp/fixture',
      unit: 'owner-game',
      envFile: '/tmp/fixture.env',
      port: 12345,
      status: 'running',
      createdAt: NOW.toISOString(),
    })
    .run();
  deps.db
    .insert(schema.commands)
    .values({
      decisionId: id,
      jobId: ids.running,
      daemonSlug: 'owner-game',
      version: 3,
      question: 'Review?',
      options: JSON.stringify(options),
      status: 'open',
      openedAt: NOW.toISOString(),
    })
    .run();
  const job = {
    jobId: ids.running,
    gameId: ids.game,
    ownerId: ids.creator,
    kind: 'feature' as const,
    state: 'running' as const,
    aiur: { daemonSlug: 'owner-game', ticket: '7' },
  };
  deps.registry.chatJobs = { get: async (jobId) => (jobId === job.jobId ? job : null), active: async () => [job] };
  if (chat)
    insertChatRow(deps.sqlite, {
      jobId: job.jobId,
      actor: 'agent',
      kind: 'command',
      command: {
        command_id: 'cp-voice-1',
        decision_id: id,
        version: 3,
        question: 'Review?',
        options,
        recommend: 'needs_work',
        status: 'open',
      },
    });
}

async function setup(chat: boolean, linked = true) {
  const deps = worked();
  seedVoiceJob(deps, chat);
  const decision = {
    decision_id: id,
    version: 3,
    ticket: { identifier: '7' },
    kind: 'command',
    authority: 'human_required',
    blocking: false,
    reversibility: 'reversible',
    question: 'Review?',
    options,
    context: { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${linked ? decisionKeyMarker('round') : ''}` },
    answer: null as unknown,
    active_answer: null,
    created_at: NOW.toISOString(),
    decision_status: 'open',
  };
  const answerAsCreator = vi.fn(async (_id: string, body: { option?: string; response?: string }) => {
    decision.answer = {
      actor: { kind: 'operator', id: ids.creator },
      option_id: body.option,
      custom_response: body.response,
    };
    decision.decision_status = 'answered';
  });
  const decide = vi.fn(async () => {
    decision.answer = { actor: { kind: 'supervisor', id: 'daemon' }, option_id: 'needs_work' };
    decision.decision_status = 'answered';
    return decision;
  });
  const message = vi.fn(async () => ({}));
  const client = {
    decision: async () => decision,
    decisions: async () => [decision],
    answerAsCreator,
    decide,
    message,
  };
  deps.aiurClientForGame = async () => client as never;
  deps.registry.aiurClientFor = () => client as never;
  const ticket = {
    ticket: '7',
    title: 'Ticket',
    labels: ['game:owner-game'],
    closedAt: null,
    updatedAt: null,
    outcome: 'Closed',
    url: 'https://example.test/issue',
  };
  deps.registry.trackerTickets = async (_repo, state) => ({ stale: false, tickets: state === 'open' ? [ticket] : [] });
  deps.registry.trackerTicket = async () => ticket;
  deps.registry.reviewHold = async () => false;
  deps.registry.reviewLabels = async () => [];
  postRound(deps.db, {
    id: 'round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '7',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW.toISOString(),
  });
  answerRound(deps.db, ids.game, 'round', {
    verdict: 'approved',
    notes: null,
    source: 'command',
    at: NOW.toISOString(),
  });
  const { app } = await makeApp(deps);
  return { deps, app, client, decision, answerAsCreator, decide, message };
}

it('delivers a spoken linked-job sibling and leaves ordinary spoken Commands unchanged', async () => {
  const linked = await setup(true);
  expect(
    await answerVoiceCommand(linked.deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'voice' }),
  ).toEqual({ status: 'answered' });
  expect(linked.answerAsCreator).toHaveBeenCalledTimes(1);
  expect(linked.message).toHaveBeenCalledTimes(1);
  expect(parseCommand(findCommand(linked.deps.sqlite, ids.running, id)!)).toMatchObject({ status: 'answered' });
  expect(getRound(linked.deps.db, ids.game, 'round')).toMatchObject({ verdict: 'approved' });
  const ordinary = await setup(true, false);
  expect(
    await answerVoiceCommand(ordinary.deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'voice' }),
  ).toEqual({ status: 'answered' });
  expect(ordinary.decide).toHaveBeenCalledTimes(1);
  expect(ordinary.answerAsCreator).not.toHaveBeenCalled();
});

it('delivers a spoken linked Command without a local chat row', async () => {
  const { deps, answerAsCreator, message } = await setup(false);
  expect(
    await answerVoiceCommand(deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'voice-direct' }),
  ).toEqual({ status: 'answered' });
  expect(answerAsCreator).toHaveBeenCalledTimes(1);
  expect(message).toHaveBeenCalledTimes(1);
});

it('delivers a linked binary Command answered from a voice question session', async () => {
  const { deps, decision, answerAsCreator, message } = await setup(false);
  deps.db.update(schema.jobs).set({ aiurIssueNumber: null }).where(eq(schema.jobs.id, ids.running)).run();
  decision.context.long_context_markdown += `\n${CREATOR_TEXT_ONLY_MARKER}`;
  expect(
    await answerVoiceCommand(deps, {
      target: { kind: 'questions', game_id: ids.game, creator_id: ids.creator },
      command_id: id,
      choice: 'needs work',
      idempotency_key: 'questions-voice',
    }),
  ).toEqual({ status: 'answered' });
  expect(answerAsCreator).toHaveBeenCalledTimes(1);
  expect(message).toHaveBeenCalledTimes(1);
});

it('delivers a linked job Command skipped to its recommendation', async () => {
  const { app, answerAsCreator, message } = await setup(true);
  const response = await app.request(`/api/v1/jobs/${ids.running}/commands/cp-voice-1/skip`, {
    method: 'POST',
    headers: asUser(ids.creator),
  });
  expect(response.status).toBe(200);
  expect(answerAsCreator).toHaveBeenCalledTimes(1);
  expect(message).toHaveBeenCalledTimes(1);
});

it('does not deliver a spoken sibling when a different answer wins', async () => {
  const { deps, decision, answerAsCreator, message } = await setup(false);
  answerAsCreator.mockImplementationOnce(async () => {
    decision.answer = { actor: { kind: 'operator', id: ids.creator }, option_id: 'approved' };
    decision.decision_status = 'answered';
  });
  await answerVoiceCommand(deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'stale-voice' });
  expect(message).not.toHaveBeenCalled();
  await reconcileReviewDeliveries(deps);
  expect(message).not.toHaveBeenCalled();
});

it('does not deliver a job review when the creator answer did not win', async () => {
  const { deps, app, decision, answerAsCreator, message } = await setup(true);
  answerAsCreator.mockImplementationOnce(async () => {
    decision.answer = {
      actor: { kind: 'operator', id: ids.creator },
      custom_response: JSON.stringify({
        kind: 'question_answers',
        answers: [{ option_id: 'approved', verdict: 'like' }],
      }),
    };
    decision.decision_status = 'answered';
  });
  await app.request(`/api/v1/jobs/${ids.running}/commands/cp-voice-1/answer`, {
    method: 'POST',
    headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
    body: JSON.stringify({ option_id: 'needs_work', review: { likes: ['needs_work'], dislikes: [], reReview: false } }),
  });
  expect(message).not.toHaveBeenCalled();
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .some(({ key }) => key.startsWith('command:review-delivery:')),
  ).toBe(false);
});

it('does not deliver a game review when the creator answer did not win', async () => {
  const { app, decision, answerAsCreator, message } = await setup(false);
  answerAsCreator.mockImplementationOnce(async () => {
    decision.answer = { actor: { kind: 'operator', id: ids.creator }, option_id: 'approved' };
    decision.decision_status = 'answered';
  });
  await app.request(`/api/v1/games/${ids.game}/commands/${id}/answer`, {
    method: 'POST',
    headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
    body: JSON.stringify({ version: 3, option_id: 'needs_work', review: { likes: ['needs_work'], dislikes: [] } }),
  });
  expect(message).not.toHaveBeenCalled();
});

it('keeps a confirmed answer queued when verification is temporarily unavailable', async () => {
  const { deps, client, decision, message } = await setup(false);
  vi.spyOn(client, 'decision')
    .mockImplementationOnce(async () => decision)
    .mockRejectedValueOnce(new Error('offline'));
  expect(
    await answerVoiceCommand(deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'verify-retry' }),
  ).toEqual({ status: 'answered' });
  expect(message).not.toHaveBeenCalled();
  await reconcileReviewDeliveries(deps);
  await reconcileReviewDeliveries(deps);
  expect(message).toHaveBeenCalledTimes(1);
});

it('fails closed when a linked job preflight is unavailable and permits a retry', async () => {
  const { deps, client, decide, answerAsCreator, message } = await setup(true);
  vi.spyOn(client, 'decision').mockRejectedValueOnce(new Error('offline'));
  expect(
    await answerVoiceCommand(deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'preflight' }),
  ).toEqual({ status: 'failed' });
  expect(decide).not.toHaveBeenCalled();
  expect(
    await answerVoiceCommand(deps, { target, command_id: id, choice: 'needs work', idempotency_key: 'preflight' }),
  ).toEqual({ status: 'answered' });
  expect(answerAsCreator).toHaveBeenCalledTimes(1);
  expect(message).toHaveBeenCalledTimes(1);
});
