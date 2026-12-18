import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { createGameRow, getGameAccess } from '../src/games/games.js';
import { addAllowedUser, setAllowedRole } from '../src/auth/allow-list.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'owner',
  displayName: 'Owner',
  email: 'owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const editor: TestUser = { ...owner, userId: 'editor', displayName: 'Editor', email: 'editor@example.test' };
const player: TestUser = { ...editor, userId: 'player', email: 'player@example.test', capability: 'player' };
const outsider: TestUser = { ...editor, userId: 'outsider', email: 'outsider@example.test' };

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, editor, player, outsider]);
  const now = new Date();
  deps.db
    .insert(schema.games)
    .values({
      id: 'game',
      ownerId: owner.userId,
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now.toISOString(),
    })
    .run();
  deps.db
    .insert(schema.allowedUsers)
    .values([
      { email: owner.email, role: 'maker', addedBy: owner.userId, addedAt: now.toISOString() },
      { email: editor.email, role: 'maker', addedBy: owner.userId, addedAt: now.toISOString() },
      { email: player.email, role: 'player', addedBy: owner.userId, addedAt: now.toISOString() },
      { email: outsider.email, role: 'maker', addedBy: owner.userId, addedAt: now.toISOString() },
      { email: 'invited@example.test', role: 'maker', addedBy: owner.userId, addedAt: now.toISOString() },
    ])
    .run();
  deps.db
    .insert(schema.user)
    .values(
      [owner, editor, player, outsider].map((user) => ({
        id: user.userId,
        email: user.email,
        name: user.displayName,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  return { deps, ...(await makeApp(deps)) };
}

const put = (app: Awaited<ReturnType<typeof makeApp>>['app'], actor: string, email: string, access: string) =>
  app.request(`/api/v1/games/game/access/${encodeURIComponent(email)}`, {
    method: 'PUT',
    headers: { ...asUser(actor), 'content-type': 'application/json' },
    body: JSON.stringify({ access }),
  });

describe('game access', () => {
  it('records an explicit hide even when the generated default is already hidden', async () => {
    const { app, deps } = await setup();
    deps.sqlite
      .prepare(
        "INSERT OR REPLACE INTO game_access (game_id, email, access, updated_by, updated_at) VALUES ('game', 'invited@example.test', 'hide', 'system', '2026-01-01')",
      )
      .run();
    expect((await put(app, owner.userId, 'invited@example.test', 'hide')).status).toBe(200);
    expect(
      deps.sqlite.prepare("SELECT access, actor_id FROM game_access_audit WHERE email = 'invited@example.test'").get(),
    ).toEqual({ access: 'hide', actor_id: owner.userId });
  });

  it('allows a granted editor to update Demo and rejects them after revocation', async () => {
    const { app } = await setup();
    expect((await put(app, owner.userId, outsider.email, 'edit')).status).toBe(200);
    const patch = () =>
      app.request('/api/v1/games/game', {
        method: 'PATCH',
        headers: { ...asUser(outsider.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ demo: true }),
      });
    const updated = await patch();
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ demo: true });
    expect((await put(app, owner.userId, outsider.email, 'hide')).status).toBe(200);
    expect((await patch()).status).not.toBe(200);
  });

  it('keeps pending invitations hidden on games created before or after the invite', async () => {
    const { deps } = await setup();
    addAllowedUser(deps.db, { email: 'new@example.test', role: 'maker', addedBy: owner.userId });
    const later = createGameRow(deps.db, {
      ownerId: owner.userId,
      title: 'Later',
      repoVisibility: 'private',
    });
    const now = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: 'new',
        email: 'new@example.test',
        name: 'New',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(getGameAccess(deps.db, 'game', 'new')).toBe('hide');
    expect(getGameAccess(deps.db, later.id, 'new')).toBe('hide');
  });

  it('lets the owner set an invited editor access before their first sign-in', async () => {
    const { app, deps } = await setup();
    expect((await put(app, owner.userId, 'invited@example.test', 'edit')).status).toBe(200);
    const now = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: 'invited',
        email: 'invited@example.test',
        name: 'Invited',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(getGameAccess(deps.db, 'game', 'invited')).toBe('edit');
    expect((await put(app, owner.userId, 'invited@example.test', 'hide')).status).toBe(200);
    expect(getGameAccess(deps.db, 'game', 'invited')).toBe('hide');
    expect(
      deps.db
        .select()
        .from(schema.gameAccessAudit)
        .all()
        .map((row) => [row.previousAccess, row.access]),
    ).toEqual([
      ['hide', 'edit'],
      ['edit', 'hide'],
    ]);
  });

  it('rejects changes by nonowners and edit access for players', async () => {
    const { app } = await setup();
    expect((await put(app, editor.userId, editor.email, 'edit')).status).toBe(404);
    expect((await put(app, owner.userId, player.email, 'edit')).status).toBe(400);
    expect((await put(app, owner.userId, owner.email, 'hide')).status).toBe(409);
  });

  it('applies play and hide to a private game even after a grant changes', async () => {
    const { app } = await setup();
    const read = () => app.request('/api/v1/games/game', { headers: asUser(editor.userId) });
    expect((await read()).status).toBe(404);
    expect((await put(app, owner.userId, editor.email, 'play')).status).toBe(200);
    expect((await read()).status).toBe(200);
    expect((await put(app, owner.userId, editor.email, 'hide')).status).toBe(200);
    expect((await read()).status).toBe(403);
  });

  it('allows only a granted editor to read a game ticket chat', async () => {
    const { app, deps } = await setup();
    deps.registry.chatJobs = {
      get: async () => ({
        jobId: 'job',
        gameId: 'game',
        ownerId: owner.userId,
        kind: 'feature',
        state: 'running',
        aiur: null,
      }),
      active: async () => [],
    };
    const read = (id: string) => app.request(`/api/v1/jobs/j_${'0'.repeat(36)}/chat/messages`, { headers: asUser(id) });
    expect((await read(editor.userId)).status).toBe(404);
    expect((await put(app, owner.userId, editor.email, 'edit')).status).toBe(200);
    expect((await read(editor.userId)).status).toBe(200);
    const listing = await app.request('/api/v1/games', { headers: asUser(editor.userId) });
    const body = (await listing.json()) as { games: Array<{ id: string; canEdit: boolean; canManageAccess: boolean }> };
    expect(body.games.find((game) => game.id === 'game')).toMatchObject({ canEdit: true, canManageAccess: false });
    expect((await app.request('/api/v1/games/game/editor/previews', { headers: asUser(editor.userId) })).status).toBe(
      200,
    );
    expect((await read(player.userId)).status).toBe(403);
    expect((await put(app, owner.userId, editor.email, 'hide')).status).toBe(200);
    expect((await read(editor.userId)).status).toBe(403);
  });

  it('removes edit access when a user becomes a player', async () => {
    const { app, deps } = await setup();
    expect((await put(app, owner.userId, editor.email, 'edit')).status).toBe(200);
    expect(setAllowedRole(deps.db, editor.email, 'player', owner.userId)).toBe(true);
    expect(getGameAccess(deps.db, 'game', editor.userId)).toBe('play');
    expect(deps.db.select().from(schema.gameAccessAudit).all().at(-1)).toMatchObject({
      previousAccess: 'edit',
      access: 'play',
      actorId: owner.userId,
    });
  });

  it('allows another maker to edit only after an explicit grant', async () => {
    const { app } = await setup();
    const previews = () => app.request('/api/v1/games/game/editor/previews', { headers: asUser(outsider.userId) });
    expect((await previews()).status).toBe(404);
    expect((await put(app, owner.userId, outsider.email, 'edit')).status).toBe(200);
    expect((await previews()).status).toBe(200);
    expect((await put(app, owner.userId, outsider.email, 'hide')).status).toBe(200);
    expect((await previews()).status).toBe(403);
  });
});
