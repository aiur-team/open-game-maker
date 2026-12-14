import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../../src/app/app.js';
import { bindPreview, validPreview } from '../../src/artifacts/grants.js';
import previewRoutes from '../../src/previews/routes.js';
import { postRound } from '../../src/review-rounds/store.js';
import { ids, world } from '../builds/fixtures.js';

vi.mock('../../src/previews/live.js', () => ({
  issueLiveAccess: async () => ({ accessId: 'lv-11111111-1111-1111-1111-111111111111', version: 'v', design: {} }),
}));

it('returns a live generation without a browser capability and forbids caching', async () => {
  const { deps } = world();
  let signedIn = true;
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('agentAuthenticated', true);
      return signedIn && c.req.header('cookie') === 'session=owner'
        ? {
            kind: 'user',
            userId: ids.user,
            displayName: 'Owner',
            platformRole: 'none',
            capability: 'creator',
          }
        : null;
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1', previewRoutes);
  const resolution = await app.request(`http://example.test/api/v1/games/live-resolve/${ids.game}/12`, {
    headers: { cookie: 'session=owner' },
  });
  expect(await resolution.json()).toMatchObject({ game: { id: ids.game, owner: true } });
  const response = await app.request(`http://example.test/api/v1/games/${ids.game}/live/12`, {
    headers: { cookie: 'session=owner' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = (await response.json()) as { version: string };
  expect(body.version).toBe('v');
  expect(body).not.toHaveProperty('accessId');
  const stale = await app.request(`http://example.test/api/v1/games/${ids.game}/live/12?generation=old`, {
    headers: { cookie: 'session=owner' },
  });
  expect(stale.status).toBe(409);
  const pinned = await app.request(`http://example.test/api/v1/games/${ids.game}/live/12?generation=v`, {
    headers: { cookie: 'session=owner' },
  });
  expect(pinned.status).toBe(200);
  deps.config.allowLegacyFrameAssets = true;
  const authenticated = await app.request(`http://example.test/api/v1/games/${ids.game}/live/12`, {
    headers: { cookie: 'session=owner', 'x-ogm-live-transport': '1' },
  });
  expect(authenticated.status).toBe(200);
  expect(await authenticated.json()).not.toHaveProperty('accessId');
  const legacy = await app.request(`http://example.test/api/v1/games/${ids.game}/live/12`, {
    headers: { cookie: 'session=owner' },
  });
  expect(legacy.status).toBe(200);
  const { accessId } = (await legacy.json()) as { accessId: string };
  expect(accessId).toMatch(/^pv-/u);
  expect(await validPreview(deps, ids.game, accessId)).toBe('lv-11111111-1111-1111-1111-111111111111');
  signedIn = false;
  expect(await validPreview(deps, ids.game, accessId)).toBeNull();
  expect(
    (
      await app.request(`http://example.test/api/v1/games/${ids.game}/live/12`, {
        headers: { cookie: 'session=owner' },
      })
    ).status,
  ).toBe(401);
});

it('allows an editor to view a live preview and denies access after removal', async () => {
  const { deps } = world();
  const email = 'editor@example.test';
  const now = new Date();
  deps.db
    .insert(schema.allowedUsers)
    .values({ email, role: 'maker', addedBy: ids.user, addedAt: now.toISOString() })
    .run();
  deps.db
    .insert(schema.user)
    .values({ id: 'editor', email, name: 'Editor', emailVerified: true, createdAt: now, updatedAt: now })
    .run();
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('agentAuthenticated', true);
      return {
        kind: 'user',
        userId: 'editor',
        displayName: 'Editor',
        platformRole: 'none',
        capability: 'creator',
      };
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1', previewRoutes);
  const request = () => app.request(`http://example.test/api/v1/games/${ids.game}/live/12`);
  expect((await request()).status).toBe(404);
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email, access: 'edit', updatedBy: ids.user, updatedAt: now.toISOString() })
    .run();
  const granted = await request();
  expect(granted.status).toBe(200);
  expect(await granted.json()).not.toHaveProperty('accessId');
  deps.db
    .update(schema.gameAccess)
    .set({ access: 'hide' })
    .where(and(eq(schema.gameAccess.gameId, ids.game), eq(schema.gameAccess.email, email)))
    .run();
  expect((await request()).status).not.toBe(200);
});

it('revokes a cross-game administrator preview when the administrator is demoted', async () => {
  const { deps } = world();
  let admin = true;
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('agentAuthenticated', true);
      return {
        kind: 'user',
        userId: 'admin-user',
        platformRole: admin ? 'admin' : 'none',
        capability: 'creator',
      };
    },
  ];
  const alias = bindPreview(deps, ids.game, 'preview-source', 'admin-user', new Headers());
  expect(await validPreview(deps, ids.game, alias)).toBe('preview-source');
  admin = false;
  expect(await validPreview(deps, ids.game, alias)).toBeNull();
});

it('allows only an administrator to resolve and open another game’s active live review', async () => {
  const { deps } = world();
  let admin = true;
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('agentAuthenticated', true);
      return {
        kind: 'user',
        userId: 'other',
        platformRole: admin ? 'admin' : 'none',
        capability: 'creator',
      };
    },
  ];
  postRound(deps.db, {
    id: 'round',
    gameId: ids.game,
    track: 'game',
    phase: 'build',
    category: 'gameplay',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: JSON.stringify([{ kind: 'build', ref: 'live-round' }]),
    postedAt: '2026-11-28T00:00:00Z',
  });
  const app = createApp(deps);
  app.route('/api/v1', previewRoutes);
  const resolve = () => app.request(`/api/v1/games/live-resolve/${ids.game}/12`);
  const open = () => app.request(`/api/v1/games/${ids.game}/live/12`);
  const resolution = await resolve();
  expect(resolution.status).toBe(200);
  expect(await resolution.json()).toMatchObject({ game: { id: ids.game, owner: false } });
  const response = await open();
  expect(response.status).toBe(200);
  expect(await response.json()).not.toHaveProperty('accessId');
  admin = false;
  expect((await resolve()).status).toBe(404);
  expect((await open()).status).not.toBe(200);
});
