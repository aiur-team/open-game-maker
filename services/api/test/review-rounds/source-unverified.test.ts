import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { dismissInbox } from '../../src/commands/dismissals.js';
import {
  queueReviewDelivery,
  reconcileReviewDeliveries,
  type ReviewDelivery,
} from '../../src/commands/review-delivery.js';
import { createPendingDeliveries } from '../../src/review-rounds/pending-deliveries.js';
import { logSourceUnverified } from '../../src/review-rounds/source-unverified.js';
import { configured } from '../commands/review-delivery-fixtures.js';
import { makeDeps } from '../helpers.js';

it('logs blocked legacy review and inbox deliveries without retry spam or feedback text', async () => {
  const deps = configured(makeDeps());
  const log = vi.fn();
  deps.log = log;
  const review: ReviewDelivery = {
    source: { kind: 'game', id: 'game' },
    repo: { owner: 'owner', name: 'repo' },
    ticket: '12',
    decisionId: '',
    version: 1,
    principal: 'creator',
    text: 'private feedback',
  };
  const id = queueReviewDelivery(deps, review).slice('command:review-delivery:'.length);
  deps.db
    .delete(schema.appMeta)
    .where(eq(schema.appMeta.key, `command:review-source:${id}`))
    .run();
  const inbox = dismissInbox(deps.db, 'game:game', [{ id: 'old', version: 1, ticket: '12' }])!;
  const message = vi.fn();
  const deliver = createPendingDeliveries(
    {
      db: deps.db,
      clientForGame: async () => ({ message }) as unknown as AiurClient,
      sourceMatches: () => true,
      log,
    },
    () => Date.parse(inbox.dismissedAt) + 10_000,
  );
  let now = 10_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    await reconcileReviewDeliveries(deps);
    await reconcileReviewDeliveries(deps);
    await deliver();
    await deliver();
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith({ event: 'review_delivery_source_unverified', kind: 'review_delivery', id });
    expect(log).toHaveBeenCalledWith({
      event: 'review_delivery_source_unverified',
      kind: 'inbox_dismissal',
      id: inbox.id,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private feedback');
    expect(message).not.toHaveBeenCalled();
    now += 60 * 60_000;
    await reconcileReviewDeliveries(deps);
    expect(log).toHaveBeenCalledTimes(3);
  } finally {
    clock.mockRestore();
  }
});

it('coalesces large blocked outboxes by kind rather than logging every record', () => {
  const log = vi.fn();
  for (let index = 0; index < 2_000; index++) logSourceUnverified(log, 'inbox_dismissal', `record-${index}`);
  expect(log).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith({
    event: 'review_delivery_source_unverified',
    kind: 'inbox_dismissal',
    id: 'record-0',
  });
});
