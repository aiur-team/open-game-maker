import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { createReadyReviewNotifier } from '../../src/review-rounds/ready-notifications.js';
import { postRound } from '../../src/review-rounds/store.js';
import { listNotifications } from '../../src/notify/store.js';
import { GAME, NOW, OWNER, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

const command42 = { decision_id: 'dec_0000000000000042', version: 1, ticket: '42' };
const command43 = { decision_id: 'dec_0000000000000043', version: 1, ticket: '43' };

function setup(link = true) {
  const deps = makeDeps();
  seedDesignGame(deps);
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
      checkoutPath: '/tmp/fixture-game',
      unit: 'fixture-game',
      envFile: '/tmp/fixture-game.env',
      port: 24680,
      status: 'running',
      createdAt: NOW,
    })
    .run();
  postRound(deps.db, {
    id: 'round-42',
    gameId: GAME,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW,
  });
  if (link)
    deps.db
      .insert(schema.reviewTaskLinks)
      .values({
        id: 'link-42',
        gameId: GAME,
        kind: 'round',
        itemId: 'round-42',
        repo: 'fixture/game',
        ticket: '42',
        daemon: 'lantern-bay',
        commandId: command42.decision_id,
        commandVersion: command42.version,
        linkedAt: NOW,
      })
      .run();
  return deps;
}

it('does not recheck already delivered ready items on every notifier poll', async () => {
  const deps = setup();
  const canNotify = vi.fn().mockResolvedValue(true);
  const deliver = vi.fn().mockResolvedValue(undefined);
  const notify = createReadyReviewNotifier(deps, { commands: async () => [command42], canNotify, deliver });
  await notify();
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  expect(canNotify).toHaveBeenCalledTimes(2);
});

it('does not send a pending notification for a closed ticket and retries after reopening', async () => {
  const deps = setup();
  let open = true;
  const canNotify = vi.fn(async () => open);
  const deliver = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const notify = createReadyReviewNotifier(deps, {
    commands: async () => [command42],
    canNotify,
    deliver,
  });

  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  expect(canNotify).toHaveBeenCalledTimes(2);
  const [queued] = listNotifications(deps.sqlite, OWNER, {});
  expect(queued?.data?.deliveryPending).toBe(1);

  open = false;
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  expect(canNotify).toHaveBeenCalledTimes(3);
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);

  open = true;
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(canNotify).toHaveBeenCalledTimes(4);
  expect(deliver.mock.calls[1]?.[0].id).toBe(queued?.id);
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(0);
});

it('preserves a pending notification when its ticket cannot be checked', async () => {
  const deps = setup();
  const canNotify = vi
    .fn()
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(new Error('tracker offline'))
    .mockResolvedValue(true);
  const deliver = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const notify = createReadyReviewNotifier(deps, { commands: async () => [command42], canNotify, deliver });
  await notify();
  await expect(notify()).resolves.toBeUndefined();
  expect(deliver).toHaveBeenCalledOnce();
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(1);
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(listNotifications(deps.sqlite, OWNER, {})[0]?.data?.deliveryPending).toBe(0);
});

it('checks every ticket in a pending batch once and sends when one remains open', async () => {
  const deps = setup();
  postRound(deps.db, {
    id: 'round-43',
    gameId: GAME,
    track: 'art',
    phase: 'build',
    category: 'art',
    round: 1,
    ticket: '43',
    sha: 'b'.repeat(40),
    media: '[]',
    postedAt: NOW,
  });
  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: 'link-43',
      gameId: GAME,
      kind: 'round',
      itemId: 'round-43',
      repo: 'fixture/game',
      ticket: '43',
      daemon: 'lantern-bay',
      commandId: command43.decision_id,
      commandVersion: command43.version,
      linkedAt: NOW,
    })
    .run();
  let open42 = true;
  const canNotify = vi.fn(async (_gameId: string, ticket: string) => ticket !== '42' || open42);
  const deliver = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const notify = createReadyReviewNotifier(deps, { commands: async () => [command42, command43], canNotify, deliver });
  await notify();
  expect(canNotify).toHaveBeenCalledTimes(4);
  open42 = false;
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(canNotify).toHaveBeenCalledTimes(6);
  expect(listNotifications(deps.sqlite, OWNER, {})).toHaveLength(2);
});

it('announces rounds only when their exact linked Command is currently listed', async () => {
  const deps = setup(false);
  const deliver = vi.fn(async () => {});
  let commands = [] as { decision_id: string; version: number; ticket: string }[];
  let now = new Date('2026-11-05T00:00:00Z');
  const notify = createReadyReviewNotifier(deps, { commands: async () => commands, deliver, now: () => now });
  await notify();
  expect(deliver).not.toHaveBeenCalled();

  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: 'link-42',
      gameId: GAME,
      kind: 'round',
      itemId: 'round-42',
      repo: 'fixture/game',
      ticket: '42',
      daemon: 'lantern-bay',
      commandId: command42.decision_id,
      commandVersion: command42.version,
      linkedAt: NOW,
    })
    .run();
  commands = [{ ...command42, version: 2 }];
  await notify();
  let [notice] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notice?.data?.keys))).not.toContain(`round:${GAME}:round-42`);

  commands = [command42];
  now = new Date('2026-11-05T00:11:00Z');
  await notify();
  [notice] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notice?.data?.keys))).toContain(`round:${GAME}:round-42`);
});

it('does not associate a rebound game with an old repository or daemon link', async () => {
  const deps = setup();
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'new' })
    .where(eq(schema.games.id, GAME))
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'fixture-new',
      repo: 'fixture/new',
      checkoutPath: '/tmp/fixture-new',
      unit: 'fixture-new',
      envFile: '/tmp/fixture-new.env',
      port: 24681,
      status: 'running',
      createdAt: NOW,
    })
    .run();
  const deliver = vi.fn(async () => {});
  let now = new Date('2026-11-05T00:00:00Z');
  const notify = createReadyReviewNotifier(deps, {
    commands: async () => [command42],
    deliver,
    now: () => now,
  });

  await notify();
  let [notice] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notice?.data?.keys))).not.toContain(`round:${GAME}:round-42`);

  deps.db
    .update(schema.reviewTaskLinks)
    .set({ repo: 'fixture/new' })
    .where(eq(schema.reviewTaskLinks.id, 'link-42'))
    .run();
  now = new Date('2026-11-05T00:11:00Z');
  await notify();
  [notice] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notice?.data?.keys))).not.toContain(`round:${GAME}:round-42`);

  deps.db
    .update(schema.reviewTaskLinks)
    .set({ daemon: 'fixture-new' })
    .where(eq(schema.reviewTaskLinks.id, 'link-42'))
    .run();
  now = new Date('2026-11-05T00:22:00Z');
  await notify();
  [notice] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notice?.data?.keys))).toContain(`round:${GAME}:round-42`);
});
