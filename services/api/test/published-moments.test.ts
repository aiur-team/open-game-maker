import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { storePublishedDesigns } from '../src/published-design/store.js';
import { asUser, installUsers, type TestUser } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

// #3738: a moment kept on prod opens for another player with access, and for nobody else.
const accounts = ['friend', 'other', 'stranger'].map((name): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.test`,
  platformRole: 'none',
  capability: 'player',
}));

async function world() {
  const { deps, source } = setup();
  installUsers(deps, accounts);
  for (const { userId, email } of accounts)
    deps.sqlite
      .prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)')
      .run(userId, userId, email);
  for (const email of ['friend@example.test', 'other@example.test'])
    deps.sqlite
      .prepare(
        "INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, ?, 'play', 'test', '2026-11-01T00:00:00.000Z')",
      )
      .run(ids.game, email);
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const folder = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(folder, 'design'));
  writeFileSync(join(folder, 'design', 'design.json'), JSON.stringify(designDoc()));
  const studio = createApp(deps);
  await scanRoutes(studio, { deps, role: 'studio' });
  const published = await publish(studio);
  const release = ((await published.json()) as { id: string }).id;
  await storePublishedDesigns(deps, source);
  // Prod starts from a copy of the database and has none of the studio's folders.
  const own = { ...deps, config: { ...deps.config, gamesRoot: '/nonexistent' } };
  const app = createApp(own);
  await scanRoutes(app, { deps: own, role: 'prod' });

  const playing = { rev: 0, buildId: ids.build, doc: designDoc() };
  const moment = (over: Record<string, unknown> = {}) => ({
    buildId: ids.build,
    name: 'At the gate',
    save: { saveSchemaVersion: 1, data: { hp: 3 } },
    playingDesign: playing,
    ...over,
  });
  const base = `/api/v1/games/${ids.game}`;
  const post = (path: string, user: string | undefined, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { ...(user ? asUser(user) : {}), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const keep = (user: string | undefined, body: unknown = moment()) => post(`${base}/snapshots`, user, body);
  const keptId = async (response: Response) => {
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };
  /** The three requests a shared link makes. */
  const open = async (user: string | undefined, id: string) => {
    const headers = user ? asUser(user) : {};
    const access = { gameId: ids.game, buildId: ids.build, snapshotId: id };
    return [
      (await app.request(`${base}/snapshots/${id}`, { headers })).status,
      (await app.request(`${base}/builds/${ids.build}/design?snapshot=${id}`, { headers })).status,
      (await post('/api/v1/artifacts/access', user, access)).status,
    ];
  };
  const rows = () => deps.db.select().from(schema.playSnapshots).all().length;
  return { deps, source, studio, app, release, moment, playing, base, post, keep, keptId, open, rows };
}

describe('shared moments on prod', () => {
  it('opens for another player with access, and for nobody else', async () => {
    const { app, base, keep, keptId, open } = await world();
    const id = await keptId(await keep('u-friend'));
    expect(await open('u-other', id)).toEqual([200, 200, 200]);
    expect(await open('u-stranger', id)).toEqual([404, 404, 404]);
    expect(await open(undefined, id)).toEqual([401, 401, 401]);
    const headers = asUser('u-other');
    expect(await (await app.request(`${base}/snapshots/${id}`, { headers })).json()).toMatchObject({
      save: { data: { hp: 3 } },
    });
    const design = await app.request(`${base}/builds/${ids.build}/design?snapshot=${id}`, { headers });
    expect(await design.json()).toMatchObject({ doc: designDoc(), snapshotPublic: true, loadsAsPublished: true });
  });

  it('keeps a moment shared again, and an owner’s', async () => {
    const { moment, playing, keep, keptId, open } = await world();
    const id = await keptId(await keep('u-friend'));
    const again = await keep('u-other', moment({ playingDesign: undefined, sourceSnapshotId: id }));
    expect(await open('u-friend', await keptId(again))).toEqual([200, 200, 200]);
    await keptId(await keep(ids.user, moment({ playingDesign: undefined, editorDesign: playing })));
  });

  it('keeps nothing from the wrong sender, a changed design, another build or too much', async () => {
    const { moment, playing, keep, rows } = await world();
    const changed = { ...playing, rev: 1 };
    const cases = [
      [undefined, moment(), 401],
      ['u-stranger', moment(), 404],
      ['u-friend', moment({ playingDesign: changed }), 404],
      [ids.user, moment({ playingDesign: undefined, editorDesign: changed }), 404],
      ['u-friend', moment({ playingDesign: undefined, editorDesign: playing }), 404],
      ['u-friend', moment({ buildId: ids.build2, playingDesign: { ...playing, buildId: ids.build2 } }), 404],
      ['u-friend', moment({ playingDesign: undefined }), 409],
      ['u-friend', moment({ save: { saveSchemaVersion: 1, data: 'x'.repeat(700_000) } }), 413],
      ['u-friend', { nothing: true }, 400],
    ] as const;
    for (const [user, body, status] of cases) expect((await keep(user, body)).status).toBe(status);
    expect(rows()).toBe(0);
  });

  it('does not open a moment of an older version, or a private one', async () => {
    const { deps, studio, keep, keptId, open } = await world();
    const id = await keptId(await keep('u-friend'));
    deps.db.update(schema.playSnapshots).set({ playablePublic: false }).run();
    expect(await open(ids.user, id)).toEqual([404, 404, 404]);
    deps.db.update(schema.playSnapshots).set({ playablePublic: true }).run();
    expect((await publish(studio)).status).toBe(201);
    expect(await open('u-friend', id)).toEqual([404, 404, 404]);
  });

  it('answers the access check for moments only', async () => {
    const { post } = await world();
    const bare = { gameId: ids.game, buildId: ids.build };
    expect((await post('/api/v1/artifacts/access', ids.user, bare)).status).toBe(400);
  });
});
