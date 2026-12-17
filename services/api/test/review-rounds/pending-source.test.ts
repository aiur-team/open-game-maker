import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { dismissInbox, gameInboxSource, inboxDismissals } from '../../src/commands/dismissals.js';
import { deliverReview, queueReviewDelivery, type ReviewDelivery } from '../../src/commands/review-delivery.js';
import { QA_TICKET, writeQaState } from '../../src/qa/state.js';
import { deliverySourceMatches } from '../../src/review-rounds/delivery-source.js';
import { createPendingDeliveries } from '../../src/review-rounds/pending-deliveries.js';
import { postRound } from '../../src/review-rounds/store.js';
import { recordTaskSource } from '../../src/review-rounds/task-provenance.js';
import { ids, world } from '../builds/fixtures.js';
import { configured } from '../commands/review-delivery-fixtures.js';
import { makeDeps } from '../helpers.js';

it('keeps round, preview and inbox deliveries on their original game daemon after rebind', async () => {
  const { deps } = world();
  configured(deps, ids.game);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const record = dismissInbox(
    deps.db,
    `game:${ids.game}`,
    [{ id: 'question', version: 1, ticket: '12' }],
    gameInboxSource(deps.db, ids.game),
  )!;
  postRound(deps.db, {
    id: 'round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: record.dismissedAt,
  });
  deps.db.insert(schema.reviewDismissals).values({ roundId: 'round', dismissedAt: record.dismissedAt }).run();
  recordTaskSource(deps.db, ids.game, 'preview', 'build', '12');
  deps.db
    .insert(schema.previewDismissals)
    .values({ buildId: 'build', gameId: ids.game, ticket: '12', dismissedAt: record.dismissedAt })
    .run();
  const message = vi.fn().mockResolvedValue({});
  const deliver = createPendingDeliveries(
    {
      db: deps.db,
      clientForGame: async () => ({ message }) as unknown as AiurClient,
      sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
      mayDeliver: async () => true,
      log: () => {},
    },
    () => Date.parse(record.dismissedAt) + 10_000,
  );
  deps.db.update(schema.games).set({ githubOwner: 'other' }).where(eq(schema.games.id, ids.game)).run();
  deps.db.update(schema.gameDaemons).set({ repo: 'other/repo' }).where(eq(schema.gameDaemons.slug, game.slug!)).run();
  await deliver();
  expect(message).not.toHaveBeenCalled();
  expect(inboxDismissals(deps.db)[0]?.deliveredAt).toBeUndefined();
  deps.db.update(schema.games).set({ githubOwner: 'owner' }).where(eq(schema.games.id, ids.game)).run();
  deps.db.update(schema.gameDaemons).set({ repo: 'owner/repo' }).where(eq(schema.gameDaemons.slug, game.slug!)).run();
  await deliver();
  expect(message).toHaveBeenCalledTimes(3);
  expect(inboxDismissals(deps.db)[0]?.deliveredAt).toBeTruthy();
});

it('keeps ambiguous legacy inbox records pending and validates core origins', async () => {
  const deps = makeDeps();
  const legacy = dismissInbox(deps.db, 'game:g', [{ id: 'legacy', version: 1, ticket: '12' }])!;
  const core = dismissInbox(deps.db, 'core:core', [{ id: 'core', version: 1, ticket: '13' }], {
    repo: 'owner/core',
    daemon: 'core',
  })!;
  const message = vi.fn().mockResolvedValue({});
  deps.config.coreRepo = { owner: 'other', name: 'core' };
  expect(deliverySourceMatches(deps, 'core:core', 'owner/core', 'core')).toBe(false);
  expect(deliverySourceMatches(deps, 'core:core', 'other/core', 'pc')).toBe(false);
  const client = { message } as unknown as AiurClient;
  const now = () => Math.max(Date.parse(legacy.dismissedAt), Date.parse(core.dismissedAt)) + 10_000;
  await createPendingDeliveries(
    { db: deps.db, clientForGame: async () => client, clientForInboxSource: async () => client, log: () => {} },
    now,
  )();
  expect(message).not.toHaveBeenCalled();
  const deliver = createPendingDeliveries(
    {
      db: deps.db,
      clientForGame: async () => client,
      clientForInboxSource: async () => client,
      sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
      log: () => {},
    },
    now,
  );
  await deliver();
  expect(message).not.toHaveBeenCalled();
  deps.config.coreRepo = { owner: 'owner', name: 'core' };
  expect(deliverySourceMatches(deps, 'core:core', 'owner/core', 'core')).toBe(true);
  await deliver();
  expect(message).toHaveBeenCalledOnce();
  expect(message.mock.calls[0]?.[0]).toBe('13');
  expect(inboxDismissals(deps.db).find((item) => item.id === legacy.id)?.deliveredAt).toBeUndefined();
});

it('continues to deliver the synthetic QA ticket without a game daemon', async () => {
  const deps = makeDeps();
  writeQaState(deps.db, {
    userId: 'qa-user',
    email: 'qa@example.test',
    gameId: 'qa-game',
    decisions: [],
    received: [],
  });
  const record = dismissInbox(deps.db, 'game:qa-game', [{ id: 'qa', version: 1, ticket: QA_TICKET }])!;
  const message = vi.fn().mockResolvedValue({});
  const client = { message } as unknown as AiurClient;
  const deliver = createPendingDeliveries(
    { db: deps.db, clientForGame: async () => client, log: () => {} },
    () => Date.parse(record.dismissedAt) + 10_000,
  );
  await deliver();
  expect(message).toHaveBeenCalledOnce();
  deps.registry.reviewHold = async () => false;
  deps.registry.reviewLabels = async () => [];
  const input: ReviewDelivery = {
    source: { kind: 'game', id: 'qa-game' },
    repo: { owner: 'qa', name: 'qa' },
    ticket: QA_TICKET,
    decisionId: '',
    version: 1,
    principal: 'qa-user',
    text: 'QA feedback',
  };
  await deliverReview(deps, queueReviewDelivery(deps, input), input, client);
  expect(message).toHaveBeenCalledTimes(2);
});
