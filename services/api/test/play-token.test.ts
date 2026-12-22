import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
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
  const request = (user: string, buildId: string, held?: string) =>
    app.request(`/api/v1/games/${ids.game}/play-token`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ buildId, held }),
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
      u: expect.stringMatching(/^[\w-]{22}$/u),
      exp: Date.parse(expiresAt) / 1000,
    });
    // The game's own code can read the token, so it must not name the player's account.
    expect(Buffer.from(token.split('.')[0]!, 'base64url').toString()).not.toContain(ids.user);
    expect(Date.parse(expiresAt) / 1000 - now).toBeLessThanOrEqual(600);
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
    // The games host has no files for a deleted build either.
    listed.deps.db.update(schema.builds).set({ artifact: 'gc' }).where(eq(schema.builds.id, listed.draft)).run();
    expect((await listed.request(ids.user, listed.draft)).status).toBe(404);
  });

  it('gives strangers no token from the moment a published game is made private or taken down', async () => {
    const { deps, request, served } = await world({ visibility: 'listed' });
    expect((await request(player.userId, served)).status).toBe(200);
    deps.db.update(schema.games).set({ visibility: 'private' }).run();
    expect((await request(player.userId, served)).status).toBe(404);
    expect((await request(ids.user, served)).status).toBe(200);
    deps.db.update(schema.games).set({ visibility: 'listed', delistedAt: '2026-12-22T00:00:00Z' }).run();
    expect((await request(player.userId, served)).status).toBe(404);
  });

  it('renews the token of a running game after a newer version replaced its own, and gives strangers none', async () => {
    const { deps, request, served, draft } = await world({ visibility: 'listed' });
    const tokenFor = async (user: string, build: string) =>
      ((await (await request(user, build)).json()) as { token: string }).token;
    const held = await tokenFor(player.userId, served);
    const [ofAnother, ofDraft] = [await tokenFor(ids.user, served), await tokenFor(ids.user, draft)];
    const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    deps.sqlite.prepare('UPDATE builds SET created_at = ? WHERE id = ?').run(at(9), served);
    deps.sqlite.prepare('UPDATE builds SET created_at = ? WHERE id = ?').run(at(1), draft);
    deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(draft, ids.main);
    expect((await request(player.userId, served, held)).status).toBe(200);
    // A replaced version may be one that was refused or never came out: its ID alone opens nothing.
    const [body, signature] = held.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ g: ids.game, v: served, u: 'x' })).toString('base64url');
    for (const other of [undefined, '', 'x.y', body, `${forged}.${signature}`, ofAnother, ofDraft])
      expect([other, (await request(player.userId, served, other)).status]).toEqual([other, 404]);
    deps.sqlite.prepare('UPDATE builds SET created_at = ? WHERE id = ?').run(at(3), draft);
    expect((await request(player.userId, served, held)).status).toBe(404);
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
