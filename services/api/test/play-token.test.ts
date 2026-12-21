import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

// The games Worker's own check: the token the API signs must verify there.
import { verifyPlayToken } from '../../games-cdn/src/token.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

const SECRET = 'play-token-secret-of-at-least-32-bytes';
const player = {
  kind: 'user' as const,
  userId: 'u_player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none' as const,
  capability: 'player' as const,
};

async function world(options: { visibility?: 'listed' | 'private'; secret?: string } = {}) {
  const { deps, source } = setup();
  installUsers(deps, [player]);
  deps.config.playTokenSecret = options.secret ?? SECRET;
  deps.db
    .update(schema.games)
    .set({ visibility: options.visibility ?? 'private' })
    .run();
  const served = insertBuild(deps, source, { id: ids.build });
  const draft = insertBuild(deps, source, { id: ids.build2 });
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(served, ids.main);
  const { app } = await makeApp(deps);
  const request = (user: string, buildId: string, gameId: string = ids.game) =>
    app.request(`/api/v1/games/${gameId}/play-token`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ buildId }),
    });
  return { deps, request, served, draft };
}

describe('POST /api/v1/games/:id/play-token (#3324)', () => {
  it('signs a short-lived token bound to the game, build and user that the games Worker accepts', async () => {
    const { request, served } = await world();
    const response = await request(ids.user, served);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string };
    const now = Math.floor(Date.now() / 1000);
    expect(await verifyPlayToken(token, SECRET, now)).toEqual({
      g: ids.game,
      v: served,
      u: ids.user,
      exp: Date.parse(expiresAt) / 1000,
    });
    expect(Date.parse(expiresAt) / 1000 - now).toBeLessThanOrEqual(3600);
    expect(await verifyPlayToken(token, SECRET, Date.parse(expiresAt) / 1000)).toBeNull();
    expect(await verifyPlayToken(token, 'some-other-secret-of-at-least-32-bytes', now)).toBeNull();
  });

  it('checks game access: a private game refuses a player, a listed game lets them play its served build only', async () => {
    const hidden = await world();
    // A private game is not visible to a player at all.
    expect((await hidden.request(player.userId, hidden.served)).status).toBe(404);

    const listed = await world({ visibility: 'listed' });
    expect((await listed.request(player.userId, listed.served)).status).toBe(200);
    // Not the served build: only an editor may play it.
    expect((await listed.request(player.userId, listed.draft)).status).toBe(404);
    expect((await listed.request(ids.user, listed.draft)).status).toBe(200);
    expect((await listed.request(ids.user, 'build_missing')).status).toBe(404);
  });

  it('hides a listed game from a player the owner set to Hide', async () => {
    const { deps, request, served } = await world({ visibility: 'listed' });
    const at = new Date('2026-12-01T00:00:00Z');
    deps.db
      .insert(schema.user)
      .values({
        id: player.userId,
        email: player.email,
        name: 'Player',
        emailVerified: true,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    expect((await request(player.userId, served)).status).toBe(200);
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: ids.game, email: player.email, access: 'hide', updatedBy: ids.user, updatedAt: '2026-12-01' })
      .run();
    expect((await request(player.userId, served)).status).toBe(403);
  });

  it('refuses without a configured secret', async () => {
    const { request, served } = await world({ secret: '' });
    expect((await request(ids.user, served)).status).toBe(503);
  });
});
