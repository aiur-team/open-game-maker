import { expect, it, vi } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';
import {
  dismissInbox,
  gameInboxSource,
  inboxHidden,
  inboxMessageKey,
  undoInbox,
} from '../../src/commands/dismissals.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { deliverySourceMatches } from '../../src/review-rounds/delivery-source.js';
import { RaiseBody, raise } from '../../src/agent-work/raised.js';
import { makeDeps } from '../helpers.js';
import { configured } from './review-delivery-fixtures.js';

it('hides only the dismissed command version and restores it during undo', () => {
  const { db } = makeDeps();
  const item = { id: 'decision', version: 1, ticket: '42' };
  const record = dismissInbox(db, 'game:g', [item])!;
  expect(inboxHidden(db, 'game:g', 'decision', 1)).toBe(true);
  expect(inboxHidden(db, 'game:g', 'decision', 2)).toBe(false);
  expect(inboxHidden(db, 'game:other', 'decision', 1)).toBe(false);
  expect(undoInbox(db, 'game:other', record.id)).toBe(false);
  expect(undoInbox(db, 'game:g', record.id, Date.parse(record.dismissedAt) + 4999)).toBe(true);
  expect(inboxHidden(db, 'game:g', 'decision', 1)).toBe(false);
});

it('notifies each worker after undo expires and retries without changing the idempotency key', async () => {
  const deps = configured(makeDeps(), 'g');
  const items = [
    { id: 'a', version: 1, ticket: '42' },
    { id: 'b', version: 2, ticket: '43' },
  ];
  const record = dismissInbox(deps.db, 'game:g', items, gameInboxSource(deps.db, 'g'))!;
  let now = Date.parse(record.dismissedAt) + 4999;
  const message = vi.fn().mockResolvedValueOnce({ warning: 'unconfirmed' }).mockResolvedValue({});
  const sync = createReviewSync({
    db: deps.db,
    clientForGame: async () => ({ message }) as unknown as AiurClient,
    sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
    issues: {
      held: vi.fn(),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    log: () => {},
    now: () => now,
  });
  await sync();
  expect(message).not.toHaveBeenCalled();
  now++;
  expect(undoInbox(deps.db, 'game:g', record.id, now)).toBe(false);
  await sync();
  await sync();
  await sync();
  expect(message).toHaveBeenCalledTimes(3);
  expect(message.mock.calls[0]?.[2]).toBe(inboxMessageKey(record, items[0]!));
  expect(message.mock.calls[1]?.[2]).toBe(inboxMessageKey(record, items[0]!));
  expect(message.mock.calls[2]?.[2]).toBe(inboxMessageKey(record, items[1]!));
});

it('sends no worker a message about a dismissed question that an agent from outside raised', async () => {
  const deps = configured(makeDeps(), 'g');
  const options = [{ label: 'A' }, { label: 'B' }];
  const body = RaiseBody.parse({ requestId: 'r', question: 'Which?', options });
  const { id } = await raise(deps, { gameId: 'g', ticket: '42', key: 'k', creatorId: 'u', body });
  const origin = gameInboxSource(deps.db, 'g');
  const record = dismissInbox(deps.db, 'game:g', [{ id, version: 1, ticket: '42' }], origin)!;
  const message = vi.fn().mockResolvedValue({});
  const sync = createReviewSync({
    db: deps.db,
    clientForGame: async () => ({ message }) as unknown as AiurClient,
    sourceMatches: () => true,
    issues: {
      held: vi.fn(),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    log: () => {},
    now: () => Date.parse(record.dismissedAt) + 5000,
  });
  await sync();
  expect(message).not.toHaveBeenCalled();
});
