import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { createReadyReviewNotifier, startReadyReviewNotifier } from '../../src/review-rounds/ready-notifications.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { listNotifications } from '../../src/notify/store.js';
import {
  DECISION_ID,
  GAME,
  NOW,
  OWNER,
  insertOpenDesignCommand,
  seedDesignGame,
} from '../design-decisions/fixtures.js';
import { makeApp, makeDeps } from '../helpers.js';

function linkRound(
  deps: ReturnType<typeof makeDeps>,
  gameId: string,
  roundId: string,
  ticket: string,
  commandId = `decision-${roundId}`,
) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get()!;
  const slug = game.slug ?? `fixture-${gameId.slice(-8)}`;
  deps.db
    .update(schema.games)
    .set({ slug, githubOwner: 'fixture', githubRepo: 'game' })
    .where(eq(schema.games.id, gameId))
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug,
      repo: 'fixture/game',
      checkoutPath: `/tmp/${slug}`,
      unit: `unit-${slug}`,
      envFile: `/tmp/${slug}.env`,
      port: 20000 + parseInt(gameId.slice(-4), 16),
      status: 'running',
      createdAt: NOW,
    })
    .onConflictDoNothing()
    .run();
  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: `link:${gameId}:${roundId}`,
      gameId,
      kind: 'round',
      itemId: roundId,
      repo: 'fixture/game',
      ticket,
      daemon: slug,
      commandId,
      commandVersion: 1,
      linkedAt: NOW,
    })
    .run();
}

function linkedCommands(deps: ReturnType<typeof makeDeps>, gameId: string) {
  return deps.db
    .select()
    .from(schema.reviewTaskLinks)
    .all()
    .filter((link) => link.gameId === gameId)
    .map((link) => ({ decision_id: link.commandId, version: link.commandVersion, ticket: link.ticket }));
}

it('sends one durable notification per creator for each batch of new rounds and Commands', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const secondGame = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e99';
  const secondOwner = 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e99';
  deps.db
    .insert(schema.games)
    .values({
      id: secondGame,
      ownerId: secondOwner,
      title: 'Other',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW,
    })
    .run();
  const row = {
    gameId: GAME,
    track: 'art',
    category: 'art' as const,
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW,
  };
  postRound(deps.db, { ...row, id: 'old', phase: 'mock' });
  postRound(deps.db, { ...row, id: 'new', phase: 'build' });
  postRound(deps.db, { ...row, id: 'other', gameId: secondGame, phase: 'mock' });
  linkRound(deps, GAME, 'new', '42');
  linkRound(deps, secondGame, 'other', '42');
  let gameCommands = [
    { decision_id: 'd1', version: 1 },
    { decision_id: 'd2', version: 1 },
  ];
  const commands = vi.fn(async (game: { id: string }) => [
    ...(game.id === GAME ? gameCommands : []),
    ...linkedCommands(deps, game.id),
  ]);
  const deliver = vi.fn(async () => {});
  const makeNotifier = () =>
    createReadyReviewNotifier(deps, { commands, deliver, now: () => new Date('2026-11-05T00:00:00Z') });
  const notify = makeNotifier();
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  const [first] = listNotifications(deps.sqlite, OWNER, {});
  expect(first).toMatchObject({ kind: 'review.ready', url: '/all' });
  expect(JSON.parse(String(first!.data!.keys))).toEqual([
    `round:${GAME}:new`,
    `command:${GAME}:d1:1`,
    `command:${GAME}:d2:1`,
    `command:${GAME}:decision-new:1`,
  ]);
  expect(listNotifications(deps.sqlite, secondOwner, {})).toHaveLength(1);
  await notify();
  await makeNotifier()();
  expect(deliver).toHaveBeenCalledTimes(2);
  gameCommands = [...gameCommands, { decision_id: 'd3', version: 1 }];
  postRound(deps.db, { ...row, id: 'another', phase: 'mock', track: 'other', ticket: '43' });
  linkRound(deps, GAME, 'another', '43');
  await notify();
  expect(deliver).toHaveBeenCalledTimes(3);
  const batches = listNotifications(deps.sqlite, OWNER, {});
  expect(batches).toHaveLength(2);
  expect(batches.map((batch) => JSON.parse(String(batch.data!.keys)))).toContainEqual([
    `round:${GAME}:another`,
    `command:${GAME}:d3:1`,
    `command:${GAME}:decision-another:1`,
  ]);
});

it('looks up the latest round once per game or ticket and refreshes it on the next scan', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const row = {
    gameId: GAME,
    phase: 'mock',
    category: 'art' as const,
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW,
  };
  for (let i = 1; i <= 20; i++) {
    postRound(deps.db, { ...row, id: `published-${i}`, track: 'prototype-publish', ticket: `${100 + i}`, round: i });
    postRound(deps.db, { ...row, id: `ticket-${i}`, track: 'art', ticket: '42', round: i });
  }
  postRound(deps.db, { ...row, id: 'answered-old', track: 'art', ticket: '43', round: 21 });
  postRound(deps.db, { ...row, id: 'answered-new', track: 'art', ticket: '43', round: 22 });
  answerRound(deps.db, GAME, 'answered-new', { verdict: 'approved', notes: null, source: 'command', at: NOW });
  linkRound(deps, GAME, 'published-20', '120');
  linkRound(deps, GAME, 'ticket-20', '42');

  const prepare = vi.spyOn(deps.sqlite, 'prepare');
  const deliver = vi.fn(async () => {});
  const notify = createReadyReviewNotifier(deps, {
    commands: async (game) => linkedCommands(deps, game.id),
    deliver,
    now: () => new Date(NOW),
  });
  try {
    await notify();
    const latestQueries = () =>
      prepare.mock.calls.filter(([query]) => /review_rounds/i.test(query) && /order by julianday/i.test(query));
    expect(latestQueries()).toHaveLength(2);
    const [first] = listNotifications(deps.sqlite, OWNER, {});
    expect(JSON.parse(String(first!.data!.keys))).toEqual([
      `round:${GAME}:published-20`,
      `round:${GAME}:ticket-20`,
      `command:${GAME}:decision-published-20:1`,
      `command:${GAME}:decision-ticket-20:1`,
    ]);

    postRound(deps.db, { ...row, id: 'published-21', track: 'prototype-publish', ticket: '121', round: 21 });
    linkRound(deps, GAME, 'published-21', '121');
    await notify();
    expect(latestQueries()).toHaveLength(4);
    expect(deliver).toHaveBeenCalledTimes(2);
    const [second] = listNotifications(deps.sqlite, OWNER, {});
    expect(JSON.parse(String(second!.data!.keys))).toEqual([
      `round:${GAME}:published-21`,
      `command:${GAME}:decision-published-21:1`,
    ]);
  } finally {
    prepare.mockRestore();
  }
});

it('discovers an open creator Command through the production game inbox', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  insertOpenDesignCommand(deps);
  await makeApp(deps);
  const deliver = vi.fn(async () => {});
  await createReadyReviewNotifier(deps, { deliver })();
  expect(deliver).toHaveBeenCalledOnce();
  const [notification] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notification!.data!.keys))).toContain(`command:${GAME}:${DECISION_ID}:2`);
});

it('limits review-ready notifications to one per ticket per ten minutes', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const row = {
    gameId: GAME,
    track: 'art',
    phase: 'mock',
    category: 'art' as const,
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW,
  };
  postRound(deps.db, { ...row, id: 'first' });
  linkRound(deps, GAME, 'first', '42');
  const deliver = vi.fn(async () => {});
  let now = new Date('2026-11-05T00:00:00Z');
  const notify = createReadyReviewNotifier(deps, {
    commands: async (game) => linkedCommands(deps, game.id),
    deliver,
    now: () => now,
  });
  await notify();
  postRound(deps.db, { ...row, id: 'replacement', round: 2, postedAt: '2026-11-05T00:02:00.000Z' });
  linkRound(deps, GAME, 'replacement', '42');
  now = new Date('2026-11-05T00:05:00Z');
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  now = new Date('2026-11-05T00:10:01Z');
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
});

it('keeps same-numbered tickets in separate games on independent cooldowns', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const otherGame = 'g_9f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e98';
  deps.db
    .insert(schema.games)
    .values({
      id: otherGame,
      ownerId: OWNER,
      title: 'Other',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW,
    })
    .run();
  const row = {
    track: 'art',
    phase: 'mock',
    category: 'art' as const,
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW,
  };
  postRound(deps.db, { ...row, gameId: GAME, id: 'first' });
  linkRound(deps, GAME, 'first', '42');
  const deliver = vi.fn(async () => {});
  const notify = createReadyReviewNotifier(deps, { commands: async (game) => linkedCommands(deps, game.id), deliver });
  await notify();
  postRound(deps.db, { ...row, gameId: otherGame, id: 'other-game' });
  linkRound(deps, otherGame, 'other-game', '42');
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  const [secondNotification, firstNotification] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(firstNotification!.data!.ticketKeys))).toEqual([`${GAME}:42`]);
  expect(JSON.parse(String(secondNotification!.data!.ticketKeys))).toEqual([`${otherGame}:42`]);
});

it('batches round and Command notifications for the same ticket', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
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
  linkRound(deps, GAME, 'round-42', '42', 'decision-42');
  let now = new Date('2026-11-05T00:00:00Z');
  const deliver = vi.fn(async () => {});
  const notify = createReadyReviewNotifier(deps, {
    commands: async () => [{ decision_id: 'decision-42', version: 1, ticket: '42' }],
    deliver,
    now: () => now,
  });
  await notify();
  const [notification] = listNotifications(deps.sqlite, OWNER, {});
  expect(JSON.parse(String(notification!.data!.keys))).toEqual([
    `round:${GAME}:round-42`,
    `command:${GAME}:decision-42:1`,
  ]);
  expect(JSON.parse(String(notification!.data!.ticketKeys))).toEqual([`${GAME}:42`]);
  now = new Date('2026-11-05T00:10:01Z');
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
});

it('waits for a verified Command when a game command scan fails and retries the scan later', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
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
  linkRound(deps, GAME, 'round', '42', 'd');
  const commands = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ decision_id: 'd', version: 1, ticket: '42' }]);
  const deliver = vi.fn(async () => {});
  const notify = createReadyReviewNotifier(deps, { commands, deliver });
  await notify();
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  expect(listNotifications(deps.sqlite, OWNER, {})).toHaveLength(1);
});

it('retries a failed delivery with the same durable notification after restart', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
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
  linkRound(deps, GAME, 'round', '42');
  const deliver = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  const makeNotifier = () =>
    createReadyReviewNotifier(deps, { commands: async (game) => linkedCommands(deps, game.id), deliver });
  await makeNotifier()();
  const first = listNotifications(deps.sqlite, OWNER, {});
  expect(first).toHaveLength(1);
  expect(first[0]?.data?.deliveryPending).toBe(1);
  await makeNotifier()();
  const second = listNotifications(deps.sqlite, OWNER, {});
  expect(second).toHaveLength(1);
  expect(second[0]?.id).toBe(first[0]?.id);
  expect(second[0]?.data?.deliveryPending).toBe(0);
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(deliver.mock.calls[0]?.[0].id).toBe(deliver.mock.calls[1]?.[0].id);
});

it('does not announce a round answered while the Command scan is in flight', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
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
  const deliver = vi.fn(async () => {});
  const notify = createReadyReviewNotifier(deps, {
    commands: async () => {
      answerRound(deps.db, GAME, 'round', { verdict: 'approved', notes: null, source: 'command', at: NOW });
      return [];
    },
    deliver,
  });
  await notify();
  expect(deliver).not.toHaveBeenCalled();
});

it('does not overlap scans and stops cleanly', async () => {
  vi.useFakeTimers();
  try {
    let finish!: () => void;
    const notify = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const scheduler = startReadyReviewNotifier(notify, 1000, () => {});
    await vi.advanceTimersByTimeAsync(3000);
    expect(notify).toHaveBeenCalledOnce();
    finish();
    await scheduler.idle();
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(notify).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
