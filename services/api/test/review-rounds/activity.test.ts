import { expect, it } from 'vitest';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { linkObservedReviewCommand } from '../../src/review-rounds/task-links.js';
import { asUser, installUsers } from '../helpers.js';
import { ids, world } from '../builds/fixtures.js';

// A saved answer names only its Command, so this is how the app finds the round and the pictures it was about.
it('names the Commands that asked for a round beside the design decisions it lists', async () => {
  const { deps, app } = world();
  installUsers(deps, [
    { kind: 'user', userId: ids.user, platformRole: 'none', capability: 'creator', email: 'creator@example.test' },
  ]);
  app.route('/api/v1', roundRoutes);
  for (const [id, round] of [
    ['asked', 1],
    ['other', 2],
  ] as const)
    postRound(deps.db, {
      id,
      gameId: ids.game,
      track: 'art',
      phase: 'mock',
      category: 'art',
      round,
      ticket: '12',
      sha: 'a'.repeat(40),
      media: '[]',
      decisionIds: JSON.stringify(['enemy-lineup']),
      postedAt: '2026-11-01T00:00:00Z',
    });
  linkObservedReviewCommand(deps.db, ids.game, 'owner/repo', 'daemon', {
    ticket: '12',
    review_round_id: 'asked',
    decision_id: 'dec_0123456789abcdef',
    version: 1,
  });
  const read = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?activity=1`, {
    headers: asUser(ids.user),
  });
  const { rounds } = (await read.json()) as { rounds: { id: string }[] };
  expect(rounds.find(({ id }) => id === 'asked')).toMatchObject({
    decisionIds: ['enemy-lineup'],
    commandIds: ['dec_0123456789abcdef'],
  });
  expect(rounds.find(({ id }) => id === 'other')).toMatchObject({ commandIds: [] });
});

it('limits the activity artifact history to the owner and administrators, including answered rounds', async () => {
  const { deps, app } = world();
  const other = 'u_other';
  const player = 'u_player';
  const admin = 'u_admin';
  installUsers(deps, [
    {
      kind: 'user',
      userId: ids.user,
      platformRole: 'none',
      capability: 'creator',
      email: 'creator@example.test',
    },
    {
      kind: 'user',
      userId: other,
      platformRole: 'none',
      capability: 'creator',
      email: 'other@example.test',
    },
    {
      kind: 'user',
      userId: player,
      platformRole: 'none',
      capability: 'player',
      email: 'player@example.test',
    },
    {
      kind: 'user',
      userId: admin,
      platformRole: 'admin',
      capability: 'creator',
      email: 'admin@example.test',
    },
  ]);
  app.route('/api/v1', roundRoutes);
  postRound(deps.db, {
    id: 'old',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-11-01T00:00:00Z',
  });
  answerRound(deps.db, ids.game, 'old', {
    verdict: 'approved',
    notes: null,
    source: 'preview',
    at: '2026-11-02T00:00:00Z',
  });
  const read = (user: string) =>
    app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?includeGameplay=1&activity=1`, {
      headers: asUser(user),
    });
  const owner = await read(ids.user);
  expect(owner.status).toBe(200);
  expect(await owner.json()).toMatchObject({ rounds: [{ id: 'old', ticket: '12' }] });
  const administrator = await read(admin);
  expect(administrator.status).toBe(200);
  expect(await administrator.json()).toMatchObject({ rounds: [{ id: 'old' }] });
  expect((await read(other)).status).toBeGreaterThanOrEqual(400);
  expect((await read(player)).status).toBeGreaterThanOrEqual(400);
});

it('pages artifact history in bounded batches', async () => {
  const { deps, app } = world();
  app.route('/api/v1', roundRoutes);
  for (let round = 1; round <= 21; round += 1) {
    postRound(deps.db, {
      id: `round-${round}`,
      gameId: ids.game,
      track: 'art',
      phase: 'mock',
      category: 'art',
      round,
      ticket: '12',
      sha: 'a'.repeat(40),
      media: '[]',
      postedAt: `2026-11-${String(round).padStart(2, '0')}T00:00:00Z`,
    });
  }
  const read = async (offset: number) => {
    const response = await app.request(
      `http://example.test/api/v1/games/${ids.game}/review-rounds?activity=1&activityOffset=${offset}`,
      { headers: asUser(ids.user) },
    );
    expect(response.status).toBe(200);
    return (await response.json()) as { rounds: { id: string }[] };
  };
  expect((await read(0)).rounds).toHaveLength(20);
  expect((await read(20)).rounds.map((round) => round.id)).toEqual(['round-1']);
});
