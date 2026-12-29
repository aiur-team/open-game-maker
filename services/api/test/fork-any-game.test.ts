import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { fork, releaseId, world } from './forks-fixtures.js';
import { asUser, installUsers, seedAccounts, type TestUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

/* #4702: a maker forks every game of the instance that is not hidden from them, and owns the copy. */
const person = (key: string, capability: 'creator' | 'player', platformRole: 'none' | 'admin' = 'none'): TestUser => ({
  kind: 'user',
  userId: `u_${key}`,
  displayName: key,
  email: `${key}@example.test`,
  platformRole,
  capability,
});
const maker = person('maker', 'creator');
const player = person('player', 'player');
const admin = person('admin', 'creator', 'admin');
const json = { 'content-type': 'application/json' };

/* What the editor reads of a build: one line of text the maker can change. */
const manifest = {
  ...{ id: 'fixture', sdk: '^1.0.0', title: 'Fixture', view: 'topdown', dimension: '2d', saves: false },
  ...{
    inputs: { actions: {} },
    presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  },
  ...{ capabilities: [], palette: { categories: [], items: [] }, tools: [], gizmos: {} },
  controls: [
    {
      ...{ id: 'title.text', label: 'Title', scope: 'global', path: '/globals/title.text' },
      ...{ widget: { kind: 'text', maxLength: 40 }, default: 'Spooky Castle' },
    },
  ],
  overrides: { aliases: {}, retired: [] },
};

type Game = Partial<typeof schema.games.$inferInsert>;

async function instance(game: Game = {}, access?: 'hide' | 'play') {
  const context = await world();
  const { deps, app, artifactPath, doc } = context;
  const text = { ...doc, globals: { ...doc.globals, 'title.text': 'Spooky Castle' } };
  await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(text));
  await writeFile(join(artifactPath, 'manifest.json'), JSON.stringify(manifest));
  installUsers(deps, [maker, player, admin]);
  seedAccounts(deps, [maker, player, admin, { ...person('Creator', 'creator'), userId: ids.user }]);
  const set = (values: Game) => deps.db.update(schema.games).set(values).where(eq(schema.games.id, ids.game)).run();
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  set({ visibility: 'private', publishedReleaseId: releaseId, ...game });
  if (access)
    for (const { email } of [maker, player])
      deps.db
        .insert(schema.gameAccess)
        .values({ gameId: ids.game, email, access, updatedBy: ids.user, updatedAt: now })
        .run();
  const get = async (path: string, userId = maker.userId) => {
    const response = await app.request(`/api/v1${path}`, { headers: asUser(userId) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const listed = async (userId = maker.userId) =>
    (await get('/forkable-games', userId)).body.games as Array<Record<string, unknown>>;
  return { ...context, set, get, listed };
}

describe('a maker’s fork of another maker’s game', () => {
  it.each([
    ['private', { visibility: 'private' }],
    ['private and coming soon', { visibility: 'private', releaseState: 'coming_soon' }],
    ['coming soon', { visibility: 'listed', releaseState: 'coming_soon' }],
  ] as const)('takes a %s game from the list to a playable private copy with a changed text', async (_name, game) => {
    const { app, deps, get, listed } = await instance(game);
    expect(await listed()).toEqual([
      expect.objectContaining({ id: ids.game, title: 'Spooky Castle', creatorName: 'Creator', ...game }),
    ]);
    const offered = await get(`/games/${ids.game}/forks`);
    expect(offered).toMatchObject({ status: 200, body: { forkReleaseId: releaseId, forkRefusal: null } });

    const response = await fork(app, { visibility: 'private', name: 'Mine' }, maker.userId);
    expect(response.status).toBe(201);
    const { game: copy } = (await response.json()) as { game: { id: string } };
    const row = deps.db.select().from(schema.games).where(eq(schema.games.id, copy.id)).get();
    expect(row).toMatchObject({ ownerId: maker.userId, visibility: 'private', forkedFromGameId: ids.game });
    const build = deps.db.select().from(schema.builds).where(eq(schema.builds.gameId, copy.id)).get();
    expect(build).toMatchObject({ status: 'tested', artifact: 'present' });
    expect((await get('/games')).body.games).toContainEqual(
      expect.objectContaining({ id: copy.id, canPlay: true, canEdit: true }),
    );

    /* The copy takes the maker's change; the same change to the original is refused. */
    const change = async (gameId: string) => {
      const branch = `/api/v1/games/${gameId}/branches/main`;
      const headers = { ...asUser(maker.userId), ...json };
      const lease = await app.request(`${branch}/lease`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sessionId: 's' }),
      });
      const { token = 0 } = (await lease.json()) as { token?: number };
      return app.request(`${branch}/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRev: 0,
          leaseToken: token,
          sessionId: 's',
          kind: 'manual',
          label: 'New title',
          baseBuildId: gameId === ids.game ? ids.build : build!.id,
          commands: [{ op: 'set', control: 'title.text', targets: 'global', value: 'My castle' }],
          patches: [{ op: 'replace', path: ['globals', 'title.text'], value: 'My castle' }],
          inverse: [{ op: 'replace', path: ['globals', 'title.text'], value: 'Spooky Castle' }],
        }),
      });
    };
    const changed = await change(copy.id);
    expect([changed.status, await changed.json()]).toEqual([200, expect.objectContaining({ rev: 1 })]);
    const title = async (gameId: string, userId: string) => {
      const { body } = await get(`/games/${gameId}/branches/main/design`, userId);
      return (body.doc as { globals: Record<string, unknown> }).globals['title.text'];
    };
    expect(await title(copy.id, maker.userId)).toBe('My castle');
    expect([403, 404]).toContain((await change(ids.game)).status);
    expect(await title(ids.game, ids.user)).toBe('Spooky Castle');
  });
});

describe('which games a person may fork', () => {
  it('gives name and picture, and nothing that opens or changes the original', async () => {
    const { app, artifactPath, listed } = await instance();
    await mkdir(join(artifactPath, 'media'), { recursive: true });
    await writeFile(join(artifactPath, 'media', 'thumbnail.png'), 'picture');
    const [card] = await listed();
    expect(Object.keys(card!).sort()).toEqual([
      'coverUrl',
      'createdAt',
      'creatorName',
      'id',
      'releaseState',
      'title',
      'visibility',
    ]);
    const picture = (userId: string) =>
      app.request(new URL(String(card!.coverUrl), 'http://app.test').pathname, { headers: asUser(userId) });
    const seen = await picture(maker.userId);
    expect(seen.status).toBe(200);
    expect(await seen.text()).toBe('picture');
    expect((await picture(player.userId)).status).toBe(404);
  });

  it('leaves out what the caller can already play, and is empty for a player', async () => {
    const { listed } = await instance();
    expect(await listed(ids.user)).toEqual([]);
    expect(await listed(admin.userId)).toEqual([]);
    expect(await listed(player.userId)).toEqual([]);
    const { listed: withAccess } = await instance({}, 'play');
    expect(await withAccess()).toEqual([]);
  });

  it('keeps a hidden game hidden, however it is asked for', async () => {
    const { app, get, listed } = await instance({ visibility: 'listed' }, 'hide');
    expect(await listed()).toEqual([]);
    expect((await get(`/games/${ids.game}/forks`)).status).toBe(403);
    expect((await fork(app, { visibility: 'private' }, maker.userId)).status).toBe(403);
  });

  it('refuses a player, and does not tell them the private game exists', async () => {
    const { app, get } = await instance();
    expect((await get(`/games/${ids.game}/forks`, player.userId)).status).toBe(404);
    expect((await fork(app, { visibility: 'private' }, player.userId)).status).toBe(403);
  });

  it('keeps another account’s test game out', async () => {
    const { app, get, listed } = await instance({ test: true });
    expect(await listed()).toEqual([]);
    expect((await get(`/games/${ids.game}/forks`)).status).toBe(404);
    expect((await fork(app, { visibility: 'private' }, maker.userId)).status).toBe(404);
  });

  it('forks no delisted game, not even for its owner or an admin', async () => {
    const { app, get, listed } = await instance({ visibility: 'listed', delistedAt: now });
    expect(await listed()).toEqual([]);
    expect((await fork(app, { visibility: 'private' }, maker.userId)).status).toBe(404);
    for (const userId of [ids.user, admin.userId]) {
      const response = await fork(app, { visibility: 'private' }, userId);
      expect([response.status, await response.json()]).toEqual([409, { error: 'game_delisted' }]);
      expect((await get(`/games/${ids.game}/forks`, userId)).body).toMatchObject({
        forkReleaseId: null,
        forkRefusal: 'game_delisted',
      });
    }
  });

  it('says why a game cannot be copied now', async () => {
    const { deps, set, get } = await instance({ publishedReleaseId: null });
    const refusal = async () => (await get(`/games/${ids.game}/forks`)).body.forkRefusal;
    expect(await refusal()).toBe('not_published');
    set({ publishedReleaseId: releaseId });
    expect(await refusal()).toBeNull();
    deps.db.update(schema.builds).set({ artifact: 'gc' }).where(eq(schema.builds.id, ids.build)).run();
    expect(await refusal()).toBe('release_incomplete');
  });

  it('shows the copy to the original’s owner in the fork tree once it is published and playable', async () => {
    const { app, deps, get } = await instance();
    const response = await fork(app, { visibility: 'private', name: 'Mine' }, maker.userId);
    const { game: copy } = (await response.json()) as { game: { id: string } };
    const forks = async () => (await get(`/games/${ids.game}/forks`, ids.user)).body.forks;
    expect(await forks()).toEqual([]);
    deps.db
      .update(schema.games)
      .set({ visibility: 'listed', publishedReleaseId: 'rel_copy' })
      .where(eq(schema.games.id, copy.id))
      .run();
    expect(await forks()).toEqual([expect.objectContaining({ id: copy.id, title: 'Mine' })]);
  });
});
