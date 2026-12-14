import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GameManifest } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { emptyScene, sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import * as layout from '@ogm/games-host/layout';

import { getDesignRuntime } from '../src/design/routes.js';
import { setAllowedRole } from '../src/auth/allow-list.js';
import { collectBuildArtifact } from '../src/releases/gc.js';
import { recordFailedRelease, recordReleaseCheck } from '../src/releases/release-check-store.js';
import { signIn } from './auth-helpers.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

const save = { saveSchemaVersion: 1, data: { room: 'boss-door', hp: 2 } };

describe('snapshot build access', () => {
  it('never issues a public permit for a historical draft on the current build', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source, { id: ids.build });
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
    setAllowedRole(deps.db, 'kevin@example.com', 'maker');
    const headers = { cookie: session, 'content-type': 'application/json' };
    const userId = (await app.request('/api/v1/me', { headers })).headers.get('x-ogm-user-id')!;
    deps.db.update(schema.games).set({ ownerId: userId }).where(eq(schema.games.id, ids.game)).run();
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
    const path = `/api/v1/games/${ids.game}/branches/main/design`;
    const historical = await (await app.request(`${path}?rev=0`, { headers })).json();
    const head = await (await app.request(path, { headers })).json();
    expect(historical).not.toHaveProperty('snapshotPermit');
    expect(head).toHaveProperty('snapshotPermit');
  });

  it('keeps an editor capture public only when it matches the formerly published design', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source, { id: ids.build });
    insertBuild(deps, source, { id: ids.build2 });
    const wasmRuntime = { family: 'emscripten', threads: true } as const;
    source.set(ids.game, ids.build, designDoc(), { wasmRuntime } as GameManifest);
    source.set(ids.game, ids.build2, designDoc(), { wasmRuntime: { ...wasmRuntime, threads: false } } as GameManifest);
    deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    const { app } = await makeApp(deps);
    getDesignRuntime(deps).source = source;
    expect((await publish(app, ids.build)).status).toBe(201);
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kevin@example.com');
    setAllowedRole(deps.db, 'kevin@example.com', 'maker');
    const headers = { cookie: session, 'content-type': 'application/json' };
    const userId = (await app.request('/api/v1/me', { headers })).headers.get('x-ogm-user-id')!;
    deps.db.update(schema.games).set({ ownerId: userId }).where(eq(schema.games.id, ids.game)).run();
    const design = (await (
      await app.request(`/api/v1/games/${ids.game}/branches/main/design`, { headers })
    ).json()) as {
      rev: number;
      buildId: string;
      doc: { schemaVersion: number; globals: Record<string, unknown>; entities: object };
      snapshotPermit: string;
    };
    expect(design).toMatchObject({ branchId: ids.main, snapshotPermit: expect.any(String) });
    deps.db.update(schema.games).set({ ownerId: ids.user }).where(eq(schema.games.id, ids.game)).run();
    expect((await publish(app, ids.build2)).status).toBe(201);
    deps.db.update(schema.games).set({ ownerId: userId }).where(eq(schema.games.id, ids.game)).run();
    const editorDesign = { rev: design.rev, buildId: design.buildId, doc: design.doc };
    const capture = async (doc = editorDesign.doc) =>
      app.request(`/api/v1/games/${ids.game}/snapshots`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          buildId: ids.build,
          name: 'Editor moment',
          save,
          editorDesign: { ...editorDesign, doc },
          snapshotPermit: design.snapshotPermit,
        }),
      });
    const publicCapture = await capture();
    expect(publicCapture.status).toBe(201);
    const publicId = ((await publicCapture.json()) as { id: string }).id;
    const privateCapture = await capture({ ...editorDesign.doc, globals: { 'world.gravity': 77 } });
    expect(privateCapture.status).toBe(201);
    const privateId = ((await privateCapture.json()) as { id: string }).id;
    expect(
      (await app.request(`/api/v1/games/${ids.game}/snapshots/${publicId}`, { headers: asUser(ids.user) })).status,
    ).toBe(200);
    expect(
      (await app.request(`/api/v1/games/${ids.game}/snapshots/${privateId}`, { headers: asUser(ids.user) })).status,
    ).toBe(404);

    const designPath = `/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=`;
    const publicDesign = await app.request(`${designPath}${publicId}`, { headers: asUser(ids.user) });
    expect(publicDesign.status).toBe(200);
    expect(await publicDesign.json()).toMatchObject({ ...editorDesign, snapshotPublic: true, wasmRuntime });
    const privateDesign = await app.request(`${designPath}${privateId}`, { headers });
    expect(privateDesign.status).toBe(200);
    expect(await privateDesign.json()).toMatchObject({
      buildId: ids.build,
      doc: { globals: { 'world.gravity': 77 } },
      wasmRuntime,
    });
    expect((await app.request(`${designPath}${privateId}`, { headers: asUser(ids.user) })).status).toBe(404);
  });

  it('keeps a build when cleanup races a snapshot capture', async () => {
    const { deps, source } = setup();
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
    const designResponse = await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design`, { headers });
    const { snapshotPermit } = (await designResponse.json()) as { snapshotPermit: string };
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const proceed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const complete = vi.spyOn(layout, 'isComplete').mockImplementation(async () => {
      enter();
      await proceed;
      return true;
    });
    try {
      const request = app.request(`/api/v1/games/${ids.game}/snapshots`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          buildId: ids.build,
          name: 'During cleanup',
          save,
          snapshotPermit,
          playingDesign: {
            rev: 0,
            buildId: ids.build,
            doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
          },
        }),
      });
      await entered;
      const cleanup = collectBuildArtifact(deps, ids.build);
      release();
      expect((await request).status).toBe(201);
      await expect(cleanup).rejects.toMatchObject({ code: 'build_referenced' });
    } finally {
      release();
      complete.mockRestore();
    }
  });

  it('refuses old snapshots without design provenance, even on the current build', async () => {
    const { deps, source } = setup();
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
    const oldId = 'snap_00000000-0000-4000-8000-000000000001';
    deps.sqlite
      .prepare(
        `INSERT INTO play_snapshots
      (id, game_id, build_id, save_schema_version, payload, name, author_id, created_at)
      VALUES (?, ?, ?, 1, ?, 'Old', ?, ?)`,
      )
      .run(oldId, ids.game, ids.build, JSON.stringify(save.data), ids.user, new Date().toISOString());
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${oldId}`, { headers })).status).toBe(404);
    expect(
      (await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${oldId}`, { headers })).status,
    ).toBe(404);
    expect(
      (await app.request(`/api/v1/games/${ids.game}/snapshots/${oldId}`, { headers: asUser(ids.user) })).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${oldId}`, {
          headers: asUser(ids.user),
        })
      ).status,
    ).toBe(404);
    const recaptured = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ buildId: ids.build, name: 'Again', save, sourceSnapshotId: oldId }),
    });
    expect(recaptured.status).toBe(404);
    const shown = (await (await app.request(`/api/v1/games/${ids.game}/branches/main/design`, { headers })).json()) as {
      rev: number;
      buildId: string;
      doc: unknown;
      snapshotPermit: string;
    };
    const attestedRecapture = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Again with permit',
        save,
        sourceSnapshotId: oldId,
        snapshotPermit: shown.snapshotPermit,
        playingDesign: { rev: shown.rev, buildId: shown.buildId, doc: shown.doc },
      }),
    });
    expect(attestedRecapture.status).toBe(400);
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${oldId}`, { headers })).status).toBe(404);
  });

  it.each(['delisting', 'failed build', 'failed release'])('reopens legacy captures until %s', async (kind) => {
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
    const snapshot = async (buildId: string) => {
      const response = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          buildId,
          name: 'Boss door',
          save,
          playingDesign: {
            rev: 0,
            buildId,
            doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
          },
        }),
      });
      expect(response.status).toBe(201);
      return ((await response.json()) as { id: string }).id;
    };
    const saved = await snapshot(ids.build);
    const initialDesign = await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design`, { headers });
    expect(initialDesign.status).toBe(200);
    const { snapshotPermit } = (await initialDesign.json()) as { snapshotPermit: string };
    expect(snapshotPermit).toEqual(expect.any(String));
    const forgedResponse = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ buildId: ids.build2, name: 'Draft', save }),
    });
    expect(forgedResponse.status).toBe(409);
    const privateDraft = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({
        buildId: ids.build2,
        name: 'Draft',
        save,
        editorDesign: { rev: 0, buildId: ids.build2, doc: { schemaVersion: 1, globals: {}, entities: {} } },
      }),
    });
    expect(privateDraft.status).toBe(201);
    const forged = ((await privateDraft.json()) as { id: string }).id;
    const draft = await app.request(`/api/v1/games/${ids.game}/builds/${ids.build2}/design?snapshot=${forged}`, {
      headers,
    });
    expect(draft.status).toBe(404);
    const draftGrant = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build2, snapshotId: forged }),
    });
    expect(draftGrant.status).toBe(404);
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();

    const captureAfterUpdate = () =>
      app.request(`/api/v1/games/${ids.game}/snapshots`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          buildId: ids.build,
          name: 'Still playing',
          save,
          snapshotPermit,
          playingDesign: {
            rev: 0,
            buildId: ids.build,
            doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
          },
        }),
      });
    expect((await captureAfterUpdate()).status).toBe(201);
    const tampered = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Tampered permit',
        save,
        snapshotPermit: `${snapshotPermit}x`,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
        },
      }),
    });
    expect(tampered.status).toBe(404);
    const changedDesign = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Forged design',
        save,
        snapshotPermit,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 999 }, entities: {} },
        },
      }),
    });
    expect(changedDesign.status).toBe(404);

    const designPath = `/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${saved}`;
    const design = await app.request(designPath, { headers });
    expect(design.status).toBe(200);
    expect(design.headers.get('cache-control')).toBe('private, no-store');
    expect(await design.json()).toMatchObject({
      buildId: ids.build,
      snapshotPublic: true,
      doc: { globals: { 'world.gravity': 9.8 } },
    });
    const grant = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build, snapshotId: saved }),
    });
    expect(grant.status).toBe(200);
    const { grant: token } = (await grant.json()) as { grant: string };
    const authorize = await app.request('/api/v1/artifacts/authorize', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build, grant: token }),
    });
    expect(await authorize.json()).toEqual({ allowed: true });
    const recaptured = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ buildId: ids.build, name: 'Again', save, sourceSnapshotId: saved }),
    });
    expect(recaptured.status).toBe(201);
    const recapturedId = ((await recaptured.json()) as { id: string }).id;
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${recapturedId}`, {
          headers,
        })
      ).status,
    ).toBe(200);
    const mismatched = await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${forged}`, {
      headers,
    });
    expect(mismatched.status).toBe(404);
    const unauthorized = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build, snapshotId: forged }),
    });
    expect(unauthorized.status).toBe(404);
    const build3 = 'build_01H7KMW81X8QF3B2N5D6V9C0AZ';
    insertBuild(deps, source, { id: build3 });
    deps.db.update(schema.branches).set({ latestBuildId: build3 }).where(eq(schema.branches.id, ids.main)).run();
    const forgedGrant = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build2, snapshotId: forged }),
    });
    expect(forgedGrant.status).toBe(404);
    if (kind === 'failed build') {
      recordReleaseCheck(deps, ids.build, 'failed');
      expect((await captureAfterUpdate()).status).toBe(404);
    } else if (kind === 'failed release') {
      const first = await publish(app, ids.build);
      expect(first.status).toBe(201);
      const { id: releaseId } = (await first.json()) as { id: string };
      const { sha256 } = deps.sqlite
        .prepare<[string], { sha256: string }>(
          'SELECT s.sha256 FROM releases r JOIN override_snapshots s ON s.id = r.snapshot_id WHERE r.id = ?',
        )
        .get(releaseId)!;
      expect((await publish(app, ids.build2)).status).toBe(201);
      deps.config.artifactReleaseGate = true;
      expect((await app.request(designPath, { headers })).status).toBe(200);
      recordFailedRelease(deps, releaseId, ids.build, sha256);
      expect((await captureAfterUpdate()).status).toBe(404);
    } else {
      deps.db
        .update(schema.games)
        .set({ delistedAt: new Date().toISOString() })
        .where(eq(schema.games.id, ids.game))
        .run();
    }
    const revoked = await app.request('/api/v1/artifacts/authorize', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId: ids.build, grant: token }),
    });
    expect(await revoked.json()).toMatchObject({ allowed: false });
    const revokedDesign = await app.request(designPath, { headers });
    expect(revokedDesign.status).toBe(404);
    expect(revokedDesign.headers.get('cache-control')).toBe('private, no-store');
  });

  it('keeps editor overrides private while reopening the exact captured design for an editor', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source, { id: ids.build });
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
    const playerHeaders = { cookie: session, 'content-type': 'application/json' };
    const editorHeaders = { ...asUser(ids.user), 'content-type': 'application/json' };
    const editorDesign = {
      rev: 4,
      buildId: ids.build,
      doc: { schemaVersion: 1, globals: { 'world.gravity': 77 }, entities: {} },
    };
    const captured = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers: editorHeaders,
      body: JSON.stringify({ buildId: ids.build, name: 'Draft room', save, editorDesign }),
    });
    expect(captured.status).toBe(201);
    const { id } = (await captured.json()) as { id: string };
    const designPath = `/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${id}`;
    const design = await app.request(designPath, { headers: editorHeaders });
    expect(design.status).toBe(200);
    const privateDesign = await design.json();
    expect(privateDesign).toMatchObject(editorDesign);
    expect(privateDesign).not.toHaveProperty('snapshotPublic');
    expect((await app.request(designPath, { headers: playerHeaders })).status).toBe(404);
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${id}`, { headers: playerHeaders })).status).toBe(
      404,
    );
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/snapshots`, {
          method: 'POST',
          headers: playerHeaders,
          body: JSON.stringify({ buildId: ids.build, name: 'Forged', save, editorDesign }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/snapshots`, {
          method: 'POST',
          headers: editorHeaders,
          body: JSON.stringify({
            buildId: 'build_01H7KMW81X8QF3B2N5D6V9C0AZ',
            name: 'Missing',
            save,
            editorDesign: { ...editorDesign, buildId: 'build_01H7KMW81X8QF3B2N5D6V9C0AZ' },
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/snapshots`, {
          method: 'POST',
          headers: editorHeaders,
          body: JSON.stringify({ buildId: ids.build, name: 'Old client', save }),
        })
      ).status,
    ).toBe(409);
    const largeSave = { saveSchemaVersion: 1, data: 's'.repeat(500 * 1024) };
    const largeDesign = { ...editorDesign, doc: { ...editorDesign.doc, globals: { blob: 'd'.repeat(150 * 1024) } } };
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/snapshots`, {
          method: 'POST',
          headers: editorHeaders,
          body: JSON.stringify({ buildId: ids.build, name: 'Large', save: largeSave, editorDesign: largeDesign }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/snapshots`, {
          method: 'POST',
          headers: editorHeaders,
          body: JSON.stringify({
            buildId: ids.build,
            name: 'Too large',
            save: { saveSchemaVersion: 1, data: 's'.repeat(650 * 1024) },
            editorDesign,
          }),
        })
      ).status,
    ).toBe(413);
  });

  it('pins a released design and its scenes until the snapshot grant is revoked by rollback', async () => {
    const { deps, source } = setup({ now: () => new Date(Date.now() - 3 * 60 * 60_000) });
    deps.config.allowLegacyFrameAssets = true;
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source, { id: ids.build });
    insertBuild(deps, source, { id: ids.build2 });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    const { app } = await makeApp(deps);
    getDesignRuntime(deps).source = source;
    const first = await publish(app, ids.build);
    expect(first.status).toBe(201);
    const release1 = ((await first.json()) as { id: string }).id;
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kevin@example.com');
    setAllowedRole(deps.db, 'kevin@example.com', 'player');
    const headers = { cookie: session, 'content-type': 'application/json' };
    const head = { rev: 1, doc: emptyScene('castle-game', 'boss-room', 'smallscaleint') };
    const sceneRef = { scene: head.doc.scene, rev: head.rev, hash: sha256Canonical(head.doc) };
    writeFileSync(
      join(deps.config.gamesRoot, ids.game, ids.build, 'scene-pool.v1.json'),
      JSON.stringify({ version: 1, scenes: [head] }),
    );
    const sceneRoot = `/api/v1/games/${ids.game}/scenes`;
    const buildQuery = `build=${ids.build}`;
    const sceneRead = `${sceneRoot}/${sceneRef.scene}?${buildQuery}&rev=${sceneRef.rev}&hash=${sceneRef.hash}`;
    const ordinaryAccess = await app.request(`/api/v1/games/${ids.game}/scene-access?${buildQuery}`, { headers });
    expect(ordinaryAccess.status).toBe(200);
    const { grant: ordinaryGrant } = (await ordinaryAccess.json()) as { grant: string };
    const initialDesign = await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design`, { headers });
    const { snapshotPermit } = (await initialDesign.json()) as { snapshotPermit: string };
    expect(snapshotPermit).toEqual(expect.any(String));
    const captured = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Boss door',
        save,
        playingDesign: {
          rev: 0,
          buildId: ids.build,
          doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
        },
      }),
    });
    expect(captured.status).toBe(201);
    const { id } = (await captured.json()) as { id: string };
    const second = await publish(app, ids.build2);
    expect(second.status).toBe(201);
    const release2 = ((await second.json()) as { id: string }).id;
    /* The snapshot's scene grant comes from scene access, so it outlives the legacy frame grant route. */
    deps.config.allowLegacyFrameAssets = false;
    const grant = await app.request(`/api/v1/games/${ids.game}/scene-access?${buildQuery}&snapshot=${id}`, {
      headers,
    });
    expect(grant.status).toBe(200);
    const { grant: token } = (await grant.json()) as { grant: string };
    expect((await app.request(sceneRead, { headers: { ...headers, 'x-ogm-scene-grant': ordinaryGrant } })).status).toBe(
      404,
    );
    const sceneHeaders = { ...headers, 'x-ogm-scene-grant': token };
    const sceneList = await app.request(`${sceneRoot}?${buildQuery}`, { headers: sceneHeaders });
    expect(sceneList.status).toBe(200);
    expect(await sceneList.json()).toEqual({ scenes: [sceneRef] });
    expect(await (await app.request(sceneRead, { headers: sceneHeaders })).json()).toEqual({ head });
    expect(
      (await app.request(`/api/v1/games/${ids.game}/scene-access?${buildQuery}&snapshot=missing`, { headers })).status,
    ).toBe(404);
    deps.config.allowLegacyFrameAssets = true;
    const authorized = async () =>
      (await (
        await app.request('/api/v1/artifacts/authorize', {
          method: 'POST',
          headers,
          body: JSON.stringify({ gameId: ids.game, buildId: ids.build, grant: token }),
        })
      ).json()) as { allowed: boolean };
    expect(await authorized()).toMatchObject({ allowed: true });
    const rollback = (releaseId: string) =>
      app.request(`/api/v1/games/${ids.game}/rollback`, {
        method: 'POST',
        headers: { ...asUser(ids.user), 'content-type': 'application/json' },
        body: JSON.stringify({ releaseId }),
      });
    expect((await rollback(release1)).status).toBe(201);
    expect((await rollback(release2)).status).toBe(201);
    expect(await authorized()).toMatchObject({ allowed: false });
    expect((await app.request(sceneRead, { headers: sceneHeaders })).status).toBe(404);
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}/snapshots`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            buildId: ids.build,
            name: 'Rolled back',
            save,
            snapshotPermit,
            playingDesign: {
              rev: 0,
              buildId: ids.build,
              doc: { schemaVersion: 1, globals: { 'world.gravity': 9.8 }, entities: {} },
            },
          }),
        })
      ).status,
    ).toBe(404);
    expect(
      (await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${id}`, { headers })).status,
    ).toBe(404);
  });

  it.each(['manual rollback', 'failed release check'])('revokes a capture after %s on the same build', async (kind) => {
    const { deps, source } = setup();
    deps.config.allowLegacyFrameAssets = true;
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source, { id: ids.build });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    const { app } = await makeApp(deps);
    getDesignRuntime(deps).source = source;
    const first = await publish(app, ids.build);
    expect(first.status).toBe(201);
    const release1 = ((await first.json()) as { id: string }).id;
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kevin@example.com');
    setAllowedRole(deps.db, 'kevin@example.com', 'player');
    const headers = { cookie: session, 'content-type': 'application/json' };
    const oldDesign = (await (
      await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design`, { headers })
    ).json()) as {
      rev: number;
      buildId: string;
      doc: unknown;
      snapshotPermit: string;
    };
    expect(oldDesign).toMatchObject({ branchId: ids.main, snapshotPermit: expect.any(String) });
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
    const second = await publish(app, ids.build);
    expect(second.status).toBe(201);
    const release2 = ((await second.json()) as { id: string }).id;
    const oldCapture = await app.request(`/api/v1/games/${ids.game}/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        buildId: ids.build,
        name: 'Original room',
        save,
        snapshotPermit: oldDesign.snapshotPermit,
        playingDesign: { rev: oldDesign.rev, buildId: oldDesign.buildId, doc: oldDesign.doc },
      }),
    });
    expect(oldCapture.status).toBe(201);
    const oldId = ((await oldCapture.json()) as { id: string }).id;
    expect(
      await (
        await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${oldId}`, { headers })
      ).json(),
    ).toMatchObject({ doc: { globals: { 'world.gravity': 9.8 } } });
    const { snapshotPermit } = (await (
      await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design`, { headers })
    ).json()) as { snapshotPermit: string };
    expect(snapshotPermit).toEqual(expect.any(String));
    const captureChangedDesign = () =>
      app.request(`/api/v1/games/${ids.game}/snapshots`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          buildId: ids.build,
          name: 'Changed room',
          save,
          snapshotPermit,
          playingDesign: {
            rev: 1,
            buildId: ids.build,
            doc: { schemaVersion: 1, globals: { 'world.gravity': 77 }, entities: {} },
          },
        }),
      });
    const response = await captureChangedDesign();
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const designPath = `/api/v1/games/${ids.game}/builds/${ids.build}/design?snapshot=${id}`;
    const snapshotGrant = () =>
      app.request('/api/v1/artifacts/grant', {
        method: 'POST',
        headers,
        body: JSON.stringify({ gameId: ids.game, buildId: ids.build, snapshotId: id }),
      });
    const grant = await snapshotGrant();
    expect(grant.status).toBe(200);
    const { grant: token } = (await grant.json()) as { grant: string };
    const authorize = async () =>
      (
        await app.request('/api/v1/artifacts/authorize', {
          method: 'POST',
          headers,
          body: JSON.stringify({ gameId: ids.game, buildId: ids.build, grant: token }),
        })
      ).json();
    expect(await authorize()).toMatchObject({ allowed: true });
    const snapshotResponse = await app.request(`/api/v1/games/${ids.game}/snapshots/${id}`, { headers });
    expect(snapshotResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(await (await app.request(designPath, { headers })).json()).toMatchObject({
      doc: { globals: { 'world.gravity': 77 } },
    });
    const checkAccess = () =>
      app.request('/api/v1/artifacts/access', {
        method: 'POST',
        headers,
        body: JSON.stringify({ gameId: ids.game, buildId: ids.build, snapshotId: id }),
      });
    const framePath = '/api/v1/artifacts/frame-bindings';
    const frameHeaders = { ...headers, 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
    const registerFrame = () =>
      app.request(framePath, {
        method: 'POST',
        headers: frameHeaders,
        body: JSON.stringify({ id: 'a'.repeat(32), kind: 'build', game: ids.game, build: ids.build, snapshotId: id }),
      });
    expect((await checkAccess()).status).toBe(200);
    const registration = await registerFrame();
    expect(registration.status).toBe(200);
    const { binding } = (await registration.json()) as { binding: string };
    const boundHeaders = { ...frameHeaders, 'x-ogm-frame-binding': binding };
    const readAsset = () =>
      app.request(`/api/v1/artifacts/bytes/${ids.game}/${ids.build}/index.html`, { headers: boundHeaders });
    const renewFrame = () => app.request(`${framePath}/renew`, { method: 'POST', headers: boundHeaders });
    const hostFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('bytes', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
    try {
      expect(await (await readAsset()).text()).toBe('bytes');
    } finally {
      hostFetch.mockRestore();
    }
    expect((await renewFrame()).status).toBe(200);
    if (kind === 'failed release check') {
      deps.config.gameReleaseCheck = true;
      const verdict = await app.request(`/internal/operator/games/castle-game/builds/${ids.build}/release-check`, {
        method: 'POST',
        headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ result: 'failed', releaseId: release2 }),
      });
      expect(verdict.status).toBe(200);
      expect(await verdict.json()).toMatchObject({ rolledBack: true, releaseId: release1 });
    } else {
      const rollback = await app.request(`/api/v1/games/${ids.game}/rollback`, {
        method: 'POST',
        headers: { ...asUser(ids.user), 'content-type': 'application/json' },
        body: JSON.stringify({ releaseId: release1 }),
      });
      expect(rollback.status).toBe(201);
    }
    expect((await app.request(designPath, { headers })).status).toBe(404);
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${id}`, { headers })).status).toBe(404);
    expect((await snapshotGrant()).status).toBe(404);
    expect((await checkAccess()).status).toBe(404);
    expect((await registerFrame()).status).toBe(404);
    expect((await readAsset()).status).toBe(404);
    expect((await renewFrame()).status).toBe(404);
    expect(await authorize()).toMatchObject({ allowed: false });
    expect((await captureChangedDesign()).status).toBe(404);
    expect((await app.request(`/api/v1/games/${ids.game}/snapshots/${oldId}`, { headers })).status).toBe(200);
    expect(
      (
        await app.request('/api/v1/artifacts/grant', {
          method: 'POST',
          headers,
          body: JSON.stringify({ gameId: ids.game, buildId: ids.build }),
        })
      ).status,
    ).toBe(200);
  });
});
