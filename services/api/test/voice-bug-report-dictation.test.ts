import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createGameRow } from '../src/games/games.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const member = (userId: string, capability: 'creator' | 'player'): TestUser => ({
  kind: 'user',
  userId,
  email: `${userId}@example.com`,
  platformRole: 'none',
  capability,
});
const owner = member('u-owner', 'creator');
const creator = member('u-creator', 'creator');
const player = member('u-player', 'player');
const path = '/api/v1/voice/dictation-token?briefing=false';

async function setup() {
  const deps = makeDeps();
  Object.assign(deps.config, {
    voiceTokenSecret: 'ogm-test-secret-0123456789abcdef0123',
    voiceWsUrl: 'wss://voice.example.test/ws/voice',
  });
  installUsers(deps, [owner, creator, player]);
  const game = createGameRow(deps.db, { ownerId: owner.userId, title: 'Cellar', repoVisibility: 'private' });
  const { app } = await makeApp(deps);
  const request = (user: TestUser, target: Record<string, string>, url = path) =>
    app.request(url, {
      method: 'POST',
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ target }),
    });
  const list = () =>
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, game.id)).run();
  return { request, list, gameId: game.id };
}

const claims = async (response: Response) => {
  const { token } = (await response.json()) as { token: string };
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
};

describe('bug report dictation (#3038)', () => {
  it('lets a creator who can play a game dictate a bug report there', async () => {
    // Reports are voice-first: a creator playing someone else's game must not fall back to typing.
    const { request, list, gameId } = await setup();
    const report = {
      kind: 'edit',
      game_id: gameId,
      session_id: '123e4567-e89b-42d3-a456-426614174000',
      creator_id: creator.userId,
    };
    // A private game stays hidden from someone who cannot play it.
    expect((await request(creator, report)).status).toBe(404);

    list();
    const allowed = await request(creator, report);
    expect(allowed.status).toBe(200);
    expect(await claims(allowed)).toMatchObject({ scope: 'dictate', target: report });
  });

  it('grants the play right nothing beyond briefing-free dictation in the caller’s own name', async () => {
    const { request, list, gameId } = await setup();
    list();
    const report = {
      kind: 'edit',
      game_id: gameId,
      session_id: '123e4567-e89b-42d3-a456-426614174000',
      creator_id: creator.userId,
    };
    expect((await request(creator, report, '/api/v1/voice/token')).status).toBe(403);
    expect((await request(creator, report, '/api/v1/voice/dictation-token')).status).toBe(403);
    expect((await request(creator, { ...report, job_id: 'j-1' })).status).toBe(403);
    expect((await request(creator, { ...report, branch_id: 'main' })).status).toBe(403);
    expect((await request(creator, { ...report, creator_id: owner.userId })).status).toBe(403);
    // Dictation is paid voice, so it stays a creator's: a player-only account still types.
    expect((await request(player, { ...report, creator_id: player.userId })).status).toBe(403);
  });
});
