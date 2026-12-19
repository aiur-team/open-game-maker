import { expect, it, vi } from 'vitest';
import type { Notification } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { HttpError } from '../../src/app/errors.js';
import { createReadyReviewNotifier, queueReadyNotifications } from '../../src/review-rounds/ready-notifications.js';
import { createReminderPermissions } from '../../src/review-rounds/reminder-permissions.js';
import { writeQaState } from '../../src/qa/state.js';
import { postRound } from '../../src/review-rounds/store.js';
import { listNotifications } from '../../src/notify/store.js';
import { GAME, NOW, OWNER, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

const command = (ticket: string) => ({ decision_id: `decision-${ticket}`, version: 1, ticket });
const candidate = (ticket: string) => ({
  userId: OWNER,
  key: `command:${GAME}:decision-${ticket}:1`,
  ticketKey: `${GAME}:${ticket}`,
});
const setup = () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  return deps;
};

it('rechecks a ticket after scanning and before delivering', async () => {
  const deps = setup();
  const canNotify = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  const deliver = vi.fn<(notification: Notification) => Promise<void>>().mockResolvedValue(undefined);
  await createReadyReviewNotifier(deps, { commands: async () => [command('42')], canNotify, deliver })();
  expect(canNotify).toHaveBeenCalledTimes(2);
  expect(deliver).not.toHaveBeenCalled();
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);
});

it('delivers an available sibling without losing the unavailable ticket', async () => {
  const deps = setup();
  queueReadyNotifications(deps, [candidate('42'), candidate('43')], new Date(NOW));
  let available42 = false;
  const deliver = vi.fn<(notification: Notification) => Promise<void>>().mockResolvedValue(undefined);
  const notify = createReadyReviewNotifier(deps, {
    commands: async () => [command('42'), command('43')],
    canNotify: async (_gameId, ticket) => ticket !== '42' || available42,
    deliver,
  });
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  expect(JSON.parse(String(deliver.mock.calls[0]![0].data!.keys))).toEqual([candidate('43').key]);
  available42 = true;
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(deliver.mock.calls[1]![0].data!.keys))).toEqual([candidate('42').key]);
  expect(deliver.mock.calls[0]![0].id).not.toBe(deliver.mock.calls[1]![0].id);
});

it('does not deliver a queued command that was answered before retry', async () => {
  const deps = setup();
  queueReadyNotifications(deps, [candidate('42')], new Date(NOW));
  const deliver = vi.fn(async () => {});
  await createReadyReviewNotifier(deps, {
    commands: async () => [],
    canNotify: async () => true,
    deliver,
  })();
  expect(deliver).not.toHaveBeenCalled();
});

it('keeps a queued item pending when its game command scan is unavailable', async () => {
  const deps = setup();
  queueReadyNotifications(deps, [candidate('42')], new Date(NOW));
  const deliver = vi.fn(async () => {});
  const commands = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([command('42')]);
  const notify = createReadyReviewNotifier(deps, { commands, canNotify: async () => true, deliver });
  await notify();
  expect(deliver).not.toHaveBeenCalled();
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
});

it('keeps pending items when the production Command list reports a daemon outage', async () => {
  const deps = setup();
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'game' })
    .where(eq(schema.games.id, GAME))
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'lantern-bay',
      repo: 'fixture/game',
      checkoutPath: '/tmp/fixture',
      unit: 'fixture',
      envFile: '/tmp/fixture.env',
      port: 24680,
      status: 'running',
      createdAt: NOW,
    })
    .run();
  queueReadyNotifications(deps, [candidate('42')], new Date(NOW));
  const deliver = vi.fn(async () => {});
  await createReadyReviewNotifier(deps, { canNotify: async () => true, deliver })();
  const [pending] = listNotifications(deps.sqlite, OWNER, {});
  expect(deliver).not.toHaveBeenCalled();
  expect(pending?.data?.deliveryPending).toBe(1);
  expect(JSON.parse(String(pending?.data?.keys))).toEqual([candidate('42').key]);
});

it('keeps pending items when the game has no verifiable repository binding', async () => {
  const deps = setup();
  queueReadyNotifications(deps, [candidate('42')], new Date(NOW));
  const deliver = vi.fn(async () => {});
  await createReadyReviewNotifier(deps, { canNotify: async () => true, deliver })();
  expect(deliver).not.toHaveBeenCalled();
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);
});

it('keeps pending items when a daemon is missing even if the tracker has no open tickets', async () => {
  const deps = setup();
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'game' })
    .where(eq(schema.games.id, GAME))
    .run();
  deps.aiurClientForGame = async () => {
    throw new HttpError(409, 'daemon_not_found');
  };
  deps.registry.trackerTickets = async () => ({ tickets: [], stale: false });
  queueReadyNotifications(deps, [candidate('42')], new Date(NOW));
  await createReadyReviewNotifier(deps, { canNotify: async () => true, deliver: async () => {} })();
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);
});

it('still scans the synthetic QA game without a repository binding', async () => {
  const deps = setup();
  writeQaState(deps.db, { userId: OWNER, gameId: GAME, email: 'qa@example.test', decisions: [], received: [] });
  const client = vi.fn().mockRejectedValue(new Error('synthetic daemon offline'));
  deps.aiurClientForGame = client;
  queueReadyNotifications(deps, [candidate('42')], new Date(NOW));
  await createReadyReviewNotifier(deps, { canNotify: async () => true, deliver: async () => {} })();
  expect(client).toHaveBeenCalledWith(GAME);
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);
});

it('preserves an ambiguous legacy batch without sending or discarding it', async () => {
  const deps = setup();
  const [row] = queueReadyNotifications(deps, [candidate('42'), candidate('43')], new Date(NOW));
  const legacy = { ...row!.data };
  delete legacy.items;
  deps.sqlite.prepare('UPDATE notifications SET data_json = ? WHERE id = ?').run(JSON.stringify(legacy), row!.id);
  const deliver = vi.fn(async () => {});
  await createReadyReviewNotifier(deps, {
    commands: async () => [command('42')],
    canNotify: async () => true,
    deliver,
  })();
  expect(deliver).not.toHaveBeenCalled();
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data).toEqual(legacy);
});

it('bounds concurrent tracker calls for a large pending batch', async () => {
  const deps = setup();
  const tickets = Array.from({ length: 30 }, (_, i) => String(i + 1));
  queueReadyNotifications(deps, tickets.map(candidate), new Date(NOW));
  let active = 0;
  let peak = 0;
  const canNotify = vi.fn(async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return false;
  });
  await createReadyReviewNotifier(deps, {
    commands: async () => tickets.map(command),
    canNotify,
    deliver: async () => {},
  })();
  expect(peak).toBeLessThanOrEqual(4);
  expect(canNotify.mock.calls.length).toBeLessThanOrEqual(20);
});

it('eventually checks new tickets beyond the first 20 unavailable ones', async () => {
  const deps = setup();
  const tickets = Array.from({ length: 21 }, (_, i) => String(i + 1));
  const deliver = vi.fn(async () => {});
  const notify = createReadyReviewNotifier(deps, {
    commands: async () => tickets.map(command),
    canNotify: async (_gameId, ticket) => ticket === '21',
    deliver,
  });
  await notify();
  expect(deliver).not.toHaveBeenCalled();
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
});

it('rotates reminder checks when more than 20 tickets remain unavailable', async () => {
  const deps = setup();
  for (let i = 1; i <= 21; i++)
    postRound(deps.db, {
      id: `round-${i}`,
      gameId: GAME,
      track: 'art',
      phase: 'mock',
      category: 'art',
      round: i,
      ticket: String(i),
      sha: 'a'.repeat(40),
      media: '[]',
      postedAt: '2026-01-01T00:00:00Z',
    });
  let now = Date.parse('2026-01-03T00:00:00Z');
  const mayRemind = vi.fn(async (_source: string, ticket: string) => ticket === '21');
  const check = createReminderPermissions(deps.db, () => now, mayRemind);
  expect((await check()).size).toBe(0);
  now += 60_000;
  expect(await check()).toContain(JSON.stringify([GAME, '21']));
});
