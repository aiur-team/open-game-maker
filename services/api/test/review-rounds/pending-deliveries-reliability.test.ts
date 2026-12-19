import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import { dismissInbox, gameInboxSource, inboxDismissals, inboxMessageKey } from '../../src/commands/dismissals.js';
import { createPendingDeliveries } from '../../src/review-rounds/pending-deliveries.js';
import { recordTaskSource } from '../../src/review-rounds/task-provenance.js';
import { deliverySourceMatches } from '../../src/review-rounds/delivery-source.js';
import { configured } from '../commands/review-delivery-fixtures.js';
import { makeDeps } from '../helpers.js';

it('keeps a multi-ticket dismissal pending until every recipient can be reached', async () => {
  const deps = makeDeps();
  const commands = [
    { id: 'first', version: 1, ticket: '42' },
    { id: 'second', version: 1, ticket: '43' },
  ];
  const record = dismissInbox(deps.db, 'game:g', commands, { repo: 'owner/repo', daemon: 'game' })!;
  let available = false;
  const message = vi.fn().mockResolvedValue({});
  const deliver = createPendingDeliveries(
    {
      db: deps.db,
      clientForGame: async () => ({ message }) as unknown as AiurClient,
      mayDeliver: async (_source, ticket) => ticket === '42' || available,
      sourceMatches: async () => true,
      log: () => {},
    },
    () => Date.parse(record.dismissedAt) + 10_000,
  );
  await deliver();
  expect(message).toHaveBeenCalledTimes(1);
  expect(inboxDismissals(deps.db)[0]?.deliveredAt).toBeUndefined();
  available = true;
  await deliver();
  expect(message).toHaveBeenCalledWith(
    '43',
    expect.any(String),
    inboxMessageKey(record, commands[1]!),
    expect.any(AbortSignal),
  );
  expect(message.mock.calls[0]?.[2]).toBe(message.mock.calls[1]?.[2]);
  expect(inboxDismissals(deps.db)[0]?.deliveredAt).toBeTruthy();
});

it('gives a later delivery category a turn despite a backlog of closed previews', async () => {
  const deps = configured(makeDeps(), 'g');
  const record = dismissInbox(
    deps.db,
    'game:g',
    [{ id: 'live', version: 1, ticket: '99' }],
    gameInboxSource(deps.db, 'g'),
  )!;
  for (let i = 0; i < 21; i++) {
    recordTaskSource(deps.db, 'g', 'preview', `closed-${i}`, '42');
    deps.db
      .insert(schema.previewDismissals)
      .values({ buildId: `closed-${i}`, gameId: 'g', ticket: '42', dismissedAt: record.dismissedAt })
      .run();
  }
  let now = Date.parse(record.dismissedAt) + 10_000;
  const message = vi.fn().mockResolvedValue({});
  const deliver = createPendingDeliveries(
    {
      db: deps.db,
      clientForGame: async () => ({ message }) as unknown as AiurClient,
      sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
      mayDeliver: async (_source, ticket) => ticket === '99',
      backgroundDeliveries: true,
      log: () => {},
    },
    () => now,
  );
  for (let i = 0; i < 4; i++) {
    await deliver();
    now += 60_000;
  }
  expect(message).toHaveBeenCalledOnce();
  expect(message.mock.calls[0]?.[0]).toBe('99');
});

it('reaches later open tickets even when closed dismissals fill every retry window', async () => {
  const deps = makeDeps();
  for (let i = 0; i < 21; i++)
    dismissInbox(deps.db, 'game:g', [{ id: `command-${i}`, version: 1, ticket: `${i}` }], {
      repo: 'owner/repo',
      daemon: 'game',
    });
  const records = inboxDismissals(deps.db);
  const last = records.at(-1)!;
  let now = Date.parse(last.dismissedAt) + 10_000;
  const message = vi.fn().mockResolvedValue({});
  const deliver = createPendingDeliveries(
    {
      db: deps.db,
      clientForGame: async () => ({ message }) as unknown as AiurClient,
      mayDeliver: async (_source, ticket) => ticket === last.commands[0]!.ticket,
      sourceMatches: async () => true,
      backgroundDeliveries: true,
      log: () => {},
    },
    () => now,
  );
  for (let i = 0; i < 4; i++) {
    await deliver();
    now += 60_000;
  }
  expect(message).toHaveBeenCalledOnce();
  expect(message.mock.calls[0]?.[0]).toBe(last.commands[0]!.ticket);
});
