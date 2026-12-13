import type { GameManifest } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { getDesignRuntime } from '../src/design/routes.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

describe('Player design access', () => {
  it('returns the published snapshot after main advances and refuses draft reads', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source);
    const { app } = await makeApp(deps);
    getDesignRuntime(deps).source = source;
    expect((await publish(app)).status).toBe(201);
    const publishedRuntime = { family: 'emscripten', threads: true } as const;
    source.set(ids.game, ids.build, designDoc(), { wasmRuntime: publishedRuntime } as GameManifest);
    insertBuild(deps, source, { id: ids.build2 });
    source.set(ids.game, ids.build2, { ...designDoc(), globals: { 'world.gravity': 77 } });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: 'player' }).run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'player',
        email: 'player@example.test',
        platformRole: 'none',
        capability: 'player',
      },
      {
        kind: 'user',
        userId: 'player-admin',
        email: 'admin-player@example.test',
        platformRole: 'admin',
        capability: 'player',
      },
    ]);
    const headers = asUser('player');
    const base = `/api/v1/games/${ids.game}`;
    const published = await app.request(`${base}/branches/main/design`, { headers });
    const body = await published.json();
    expect(published.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({
      buildId: ids.build,
      branchId: ids.main,
      doc: { globals: { 'world.gravity': 9.8 } },
      wasmRuntime: publishedRuntime,
    });
    expect((await app.request(`${base}/builds/${ids.build2}/design`, { headers })).status).toBe(404);
    expect((await app.request(`${base}/branches/main/transactions?format=json`, { headers })).status).toBe(403);
    expect((await app.request(`${base}/branches/main/reapply/${ids.build2}`, { headers })).status).toBe(403);
    expect((await app.request(`${base}/branches/main/design?rev=0`, { headers })).status).toBe(403);
    const privileged = asUser('player-admin');
    expect((await app.request(`${base}/branches/main/transactions?format=json`, { headers: privileged })).status).toBe(
      403,
    );
    expect((await app.request(`${base}/branches/main/reapply/${ids.build2}`, { headers: privileged })).status).toBe(
      403,
    );
    expect((await app.request(`${base}/builds/${ids.build2}/design`, { headers: privileged })).status).toBe(404);
    const creator = await app.request(`${base}/branches/main/design`, { headers: asUser(ids.user) });
    expect(await creator.json()).toMatchObject({ buildId: ids.build2, doc: { globals: { 'world.gravity': 77 } } });
  });

  it('preserves the live main-branch overrides for legacy games without releases', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source);
    const wasmRuntime = { family: 'emscripten', threads: true } as const;
    source.set(ids.game, ids.build, designDoc(), { wasmRuntime } as GameManifest);
    deps.db
      .update(schema.branches)
      .set({ latestBuildId: ids.build, headRev: 1 })
      .where(eq(schema.branches.id, ids.main))
      .run();
    deps.sqlite
      .prepare(
        `INSERT INTO design_transactions (id, game_id, branch_id, rev, base_rev, lease_token, actor, kind, label, base_build_id, commands_json, patches_json, inverse_json, created_at) VALUES (?, ?, ?, 1, 0, 1, ?, 'manual', 'live edit', ?, '[]', ?, '[]', ?)`,
      )
      .run(
        ids.tx1,
        ids.game,
        ids.main,
        ids.user,
        ids.build,
        JSON.stringify([{ op: 'replace', path: ['globals', 'world.gravity'], value: 77 }]),
        '2026-11-01T20:30:00.000Z',
      );
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: 'player' }).run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'player',
        email: 'player@example.test',
        platformRole: 'none',
        capability: 'player',
      },
    ]);
    const { app } = await makeApp(deps);
    getDesignRuntime(deps).source = source;
    const url = `/api/v1/games/${ids.game}/branches/main/design`;
    const snapshot = {
      buildId: ids.build,
      branchId: ids.main,
      doc: { globals: { 'world.gravity': 77 } },
      wasmRuntime,
    };
    expect(await (await app.request(url, { headers: asUser('player') })).json()).toMatchObject(snapshot);
    expect(
      await (
        await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design`, { headers: asUser('player') })
      ).json(),
    ).toMatchObject(snapshot);
    expect(await (await app.request(url, { headers: asUser(ids.user) })).json()).toMatchObject(snapshot);
  });
});
