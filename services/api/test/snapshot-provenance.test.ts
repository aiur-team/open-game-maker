import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { setAllowedRole } from '../src/auth/allow-list.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { signIn } from './auth-helpers.js';
import { asUser, makeApp } from './helpers.js';
import { designDoc, ids, insertBuild, insertManualTransaction, publish, setup } from './release-fixtures.js';

const save = { saveSchemaVersion: 1, data: { room: 'boss-door' } };

async function playerGame() {
  const { deps, source } = setup();
  deps.config.allowLegacyFrameAssets = true;
  insertBuild(deps, source, { id: ids.build });
  insertBuild(deps, source, { id: ids.build2 });
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', releaseState: 'released' })
    .where(eq(schema.games.id, ids.game))
    .run();
  const { app } = await makeApp(deps);
  getDesignRuntime(deps).source = source;
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const { session } = await signIn(app, outbox, 'kevin@example.com');
  setAllowedRole(deps.db, 'kevin@example.com', 'player');
  const headers = { cookie: session, 'content-type': 'application/json' };
  return { app, deps, source, headers };
}

describe('snapshot provenance', () => {
  it('lets an editor capture a verified player design while viewing the app as a player', async () => {
    const { app, headers } = await playerGame();
    const response = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Player view',
        save,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
        },
      }),
    });
    expect(response.status).toBe(201);
    const privateResponse = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Private player view',
        save,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 77 }, entities: {} },
        },
      }),
    });
    expect(privateResponse.status).toBe(201);
    const { id } = (await privateResponse.json()) as { id: string };
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${id}`, { headers })).status).toBe(404);
  });

  it('preserves an editor revision when its document matches the published design', async () => {
    const { app, deps, headers } = await playerGame();
    deps.config.artifactReleaseGate = true;
    expect((await publish(app, ids.build)).status).toBe(201);
    insertManualTransaction(deps, { id: ids.tx1, rev: 1, label: 'No design change' });
    deps.db.update(schema.branches).set({ headRev: 1 }).where(eq(schema.branches.id, ids.main)).run();
    const editorHeaders = { ...asUser(ids.user), 'content-type': 'application/json' };
    const { rev, buildId, doc, branchId } = await (
      await app.request(`/api/v1/games/${ids.game}/branches/main/design`, { headers: editorHeaders })
    ).json();
    const editorDesign = { rev, buildId, doc };
    expect(branchId).toBe(ids.main);
    expect(editorDesign).toEqual({ rev: 1, buildId: ids.build, doc: designDoc() });
    const response = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers: editorHeaders,
      body: JSON.stringify({ buildId: ids.build, name: 'Editor revision', save, editorDesign }),
    });
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const designPath = `/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${id}`;
    const reopened = await app.request(designPath, { headers: editorHeaders });
    expect(await reopened.json()).toEqual(editorDesign);
    expect(reopened.headers.get('cache-control')).toBe('private, no-store');
    expect((await app.request(designPath, { headers })).status).toBe(404);
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${id}`, { headers })).status).toBe(404);
  });

  it('rejects an old player client that cannot identify its mounted design', async () => {
    const { app, deps, headers } = await playerGame();
    deps.sqlite
      .prepare(
        `INSERT INTO design_transactions
          (id, game_id, branch_id, rev, base_rev, lease_token, actor, kind, label, base_build_id,
           commands_json, patches_json, inverse_json, created_at)
         VALUES (?, ?, ?, 1, 0, 1, ?, 'manual', 'Change gravity', ?, ?, ?, '[]', ?)`,
      )
      .run(
        ids.tx1,
        ids.game,
        ids.main,
        ids.user,
        ids.build,
        JSON.stringify([{ op: 'set', control: 'world.gravity', targets: 'global', value: 77 }]),
        JSON.stringify([{ op: 'replace', path: ['globals', 'world.gravity'], value: 77 }]),
        new Date().toISOString(),
      );
    deps.db.update(schema.branches).set({ headRev: 1 }).where(eq(schema.branches.id, ids.main)).run();
    const response = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ buildId: ids.build, name: 'Old client', save }),
    });
    expect(response.status).toBe(409);
  });

  it('rejects combining a public source with a different presented design', async () => {
    const { app, headers } = await playerGame();
    const source = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Public source',
        save,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
        },
      }),
    });
    expect(source.status).toBe(201);
    const { id } = (await source.json()) as { id: string };
    const capture = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Private state',
        save,
        sourceSnapshotId: id,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 77 }, entities: {} },
        },
      }),
    });
    expect(capture.status).toBe(400);
  });

  it('revokes a pre-release-gate snapshot after a later rollback', async () => {
    const { app, deps, source, headers } = await playerGame();
    const design = (await (
      await app.request(`/api/v1/games/${ids.game}/branches/main/design`, { headers })
    ).json()) as { rev: number; buildId: string; doc: unknown };
    const capture = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Before releases',
        save,
        playingDesign: { rev: design.rev, buildId: design.buildId, doc: design.doc },
      }),
    });
    expect(capture.status).toBe(201);
    const { id } = (await capture.json()) as { id: string };
    deps.sqlite.prepare('UPDATE play_snapshots SET created_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', id);
    deps.config.artifactReleaseGate = true;
    const release = await publish(app, ids.build2);
    expect(release.status).toBe(201);
    const { id: releaseId } = (await release.json()) as { id: string };
    const build3 = 'build_01H7KMW81X8QF3B2N5D6V9C0AZ';
    insertBuild(deps, source, { id: build3 });
    expect((await publish(app, build3)).status).toBe(201);
    const snapshotPath = `/api/v1/games/${ids.game}/snapshots/${id}`;
    const designPath = `/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${id}`;
    expect((await app.request(snapshotPath, { headers })).status).toBe(200);
    const granted = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build, snapshotId: id }),
    });
    expect(granted.status).toBe(200);
    const { grant } = (await granted.json()) as { grant: string };
    const rollback = await app.request(`/api/v1/games/${ids.game}/rollback`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ releaseId }),
    });
    expect(rollback.status).toBe(201);
    expect((await app.request(snapshotPath, { headers })).status).toBe(404);
    expect((await app.request(designPath, { headers })).status).toBe(404);
    const authorization = await app.request('/api/v1/artifacts/authorize', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build, grant }),
    });
    expect(await authorization.json()).toMatchObject({ allowed: false });
  });

  it('revokes a released snapshot when a rollback follows another publish', async () => {
    const { app, deps, source, headers } = await playerGame();
    deps.config.artifactReleaseGate = true;
    const first = await publish(app, ids.build);
    expect(first.status).toBe(201);
    const { id: firstRelease } = (await first.json()) as { id: string };
    expect((await publish(app, ids.build2)).status).toBe(201);
    const design = (await (
      await app.request(`/api/v1/games/${ids.game}/builds/${ids.build2}/design`, { headers })
    ).json()) as { rev: number; buildId: string; doc: unknown };
    const capture = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build2,
        name: 'Second release',
        save,
        playingDesign: { rev: design.rev, buildId: design.buildId, doc: design.doc },
      }),
    });
    expect(capture.status).toBe(201);
    const { id } = (await capture.json()) as { id: string };
    const granted = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build2, snapshotId: id }),
    });
    expect(granted.status).toBe(200);
    const { grant } = (await granted.json()) as { grant: string };
    const build3 = 'build_01H7KMW81X8QF3B2N5D6V9C0AZ';
    insertBuild(deps, source, { id: build3 });
    expect((await publish(app, build3)).status).toBe(201);
    const rollback = await app.request(`/api/v1/games/${ids.game}/rollback`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ releaseId: firstRelease }),
    });
    expect(rollback.status).toBe(201);
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${id}`, { headers })).status).toBe(404);
    const authorization = await app.request('/api/v1/artifacts/authorize', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build2, grant }),
    });
    expect(await authorization.json()).toMatchObject({ allowed: false });
  });
});
