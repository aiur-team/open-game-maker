import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import {
  deliverReview,
  queueReviewDelivery,
  reconcileReviewDeliveries,
  type ReviewDelivery,
} from '../../src/commands/review-delivery.js';
import { ids, world } from '../builds/fixtures.js';
import { configured } from './review-delivery-fixtures.js';
import { makeDeps } from '../helpers.js';

it('does not send old feedback to a rebound game with the same ticket number', async () => {
  const { deps } = world();
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'old', githubRepo: 'repo' })
    .where(eq(schema.games.id, ids.game))
    .run();
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: game.slug!,
      repo: 'old/repo',
      checkoutPath: '/tmp/fixture',
      unit: 'fixture',
      envFile: '/tmp/fixture.env',
      port: 23456,
      status: 'running',
      createdAt: '2026-01-01T00:00:00Z',
    })
    .run();
  const input: ReviewDelivery = {
    source: { kind: 'game', id: ids.game },
    repo: { owner: 'old', name: 'repo' },
    ticket: '12',
    decisionId: '',
    version: 1,
    principal: 'creator',
    text: 'old feedback',
  };
  const id = queueReviewDelivery(deps, input);
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'new', githubRepo: 'repo' })
    .where(eq(schema.games.id, ids.game))
    .run();
  deps.db.update(schema.gameDaemons).set({ repo: 'new/repo' }).where(eq(schema.gameDaemons.slug, game.slug!)).run();
  deps.registry.reviewHold = async () => false;
  deps.registry.reviewLabels = async () => [];
  deps.registry.trackerTicket = async (_repo, ticket) => ({
    ticket,
    title: 'unrelated',
    labels: [],
    closedAt: null,
    updatedAt: null,
    outcome: '',
    url: 'https://example.test',
  });
  const message = vi.fn().mockResolvedValue({});
  const client = { message } as unknown as AiurClient;
  deps.aiurClientForGame = async () => client;
  await expect(deliverReview(deps, id, input, client)).rejects.toThrow();
  await reconcileReviewDeliveries(deps);
  expect(message).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, id)).get()).toBeTruthy();

  // A different daemon for the original repo is also not the queued source.
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'old', githubRepo: 'repo', slug: 'replacement-daemon' })
    .where(eq(schema.games.id, ids.game))
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'replacement-daemon',
      repo: 'old/repo',
      checkoutPath: '/tmp/fixture-replacement',
      unit: 'replacement',
      envFile: '/tmp/fixture-replacement.env',
      port: 23457,
      status: 'running',
      createdAt: '2026-01-01T00:00:00Z',
    })
    .run();
  await expect(deliverReview(deps, id, input, client)).rejects.toThrow('review_source_changed');
  expect(message).not.toHaveBeenCalled();

  // Returning to the original source resumes the same queued delivery.
  deps.db.update(schema.games).set({ slug: game.slug }).where(eq(schema.games.id, ids.game)).run();
  deps.db.update(schema.gameDaemons).set({ repo: 'old/repo' }).where(eq(schema.gameDaemons.slug, game.slug!)).run();
  await deliverReview(deps, id, input, client);
  expect(message).toHaveBeenCalledOnce();
  expect(deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, id)).get()).toBeUndefined();
});

it('retries a sibling review as a message even while the ticket awaits human review', async () => {
  const deps = configured(makeDeps());
  deps.registry.reviewHold = async () => false;
  deps.registry.reviewLabels = async () => ['agent:human-review'];
  const input: ReviewDelivery = {
    source: { kind: 'game', id: 'game' },
    repo: { owner: 'owner', name: 'repo' },
    ticket: '12',
    decisionId: '',
    version: 1,
    principal: 'creator',
    text: 'Sibling feedback',
    forceMessage: true,
  };
  const message = vi.fn().mockResolvedValueOnce({ warning: 'outcome_unknown' }).mockResolvedValue({});
  const rework = vi.fn();
  const client = { message, rework } as unknown as AiurClient;
  const id = queueReviewDelivery(deps, input);
  await expect(deliverReview(deps, id, input, client)).rejects.toThrow('review_message_unconfirmed');
  await deliverReview(deps, id, input, client);
  expect(message).toHaveBeenCalledTimes(2);
  expect(message.mock.calls[0]?.[2]).toBe(message.mock.calls[1]?.[2]);
  expect(rework).not.toHaveBeenCalled();
});
