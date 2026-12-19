import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, decisionKeyMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { getRound, postRound } from '../../src/review-rounds/store.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const owner = 'u_70000000-0000-4000-8000-000000000001';
const game = 'g_70000000-0000-4000-8000-000000000001';
const commandId = 'dec_0000000000000042';
const at = '2026-12-16T10:00:00.000Z';

function publishedReviewFixture() {
  const deps = makeDeps();
  deps.config.instanceOwnerId = owner;
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: owner,
      title: 'Game',
      slug: 'game',
      githubOwner: 'fixture',
      githubRepo: 'game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, capability: 'creator', platformRole: 'none', email: 'owner@example.test' },
  ]);
  postRound(deps.db, {
    id: 'published',
    gameId: game,
    track: 'prototype-publish',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    sourceTickets: JSON.stringify(['42']),
    postedAt: at,
  });
  const tracked = {
    ticket: '42',
    title: 'Ticket',
    labels: ['game:game'],
    closedAt: null,
    updatedAt: at,
    outcome: 'Closed',
    url: 'https://example.test/42',
  };
  deps.registry.trackerTickets = async (_repo, state) => ({ stale: false, tickets: state === 'open' ? [tracked] : [] });
  deps.registry.trackerTicket = async () => tracked;
  deps.registry.reviewLabels = async () => [];
  deps.registry.reviewHold = async () => false;
  const item = {
    decision_id: commandId,
    version: 1,
    ticket: { identifier: '42' },
    kind: 'command',
    authority: 'human_required',
    blocking: false,
    reversibility: 'reversible',
    question: 'Review the build',
    options: [
      { id: 'approved', label: 'Looks right' },
      { id: 'needs_work', label: 'Needs work' },
    ],
    context: { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${decisionKeyMarker('published')}` },
    answer: null,
    active_answer: null,
    created_at: at,
    decision_status: 'open',
  } as Decision;
  const message = vi.fn(async () => ({}));
  const rework = vi.fn(async () => ({}));
  const client = {
    decisions: async () => [item],
    decision: async () => item,
    answerAsCreator: async (_id: string, answer: { option?: string; response?: string }) => {
      item.answer = {
        actor: { kind: 'operator', id: owner },
        ...(answer.option ? { option_id: answer.option } : { custom_response: answer.response }),
      } as Decision['answer'];
    },
    message,
    rework,
    ticketTranscript: async () => ({ events: [], nextCursor: null }),
  } as unknown as AiurClient;
  deps.aiurClientForGame = async () => client;
  return { deps, client, message, rework };
}

it('delivers a published-round Command verdict once through the published review path', async () => {
  const { deps, client, message, rework } = publishedReviewFixture();
  const { app } = await makeApp(deps);
  const response = await app.request(`/api/v1/games/${game}/commands/${commandId}/answer`, {
    method: 'POST',
    headers: { ...asUser(owner), 'content-type': 'application/json' },
    body: JSON.stringify({
      option_id: 'needs_work',
      version: 1,
      review: {
        likes: ['needs_work'],
        dislikes: [],
        notes: 'Fix the build',
        reReview: true,
      },
    }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const sync = createReviewSync({
    db: deps.db,
    clientForGame: async () => client,
    mayDeliver: async () => true,
    issues: { held: async () => false } as never,
    log: () => {},
  });
  await sync();
  expect(getRound(deps.db, game, 'published')).toMatchObject({ verdict: 'needs_work', verdictSource: 'command' });
  expect(message).not.toHaveBeenCalled();
  expect(rework).toHaveBeenCalledOnce();
  expect(rework.mock.calls[0]?.[0]).toBe('42');
  expect(
    deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, 'published')).get()?.notes,
  ).toContain('Fix the build');
});
