import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { createArtifactProofVerifier } from '@ogm/games-host/artifact-proof';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { FsBaseDocSource } from '../../src/design/base-doc.js';
import { recentlySupersededBuild } from '../../src/artifacts/published.js';
import { setReleaseRuntime } from '../../src/releases/routes.js';
import { builtFiles, manifest } from '../builds/fixtures.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp } from '../helpers.js';
import { designDoc, ids, insertBuild, now, publish, setup, sha } from '../release-fixtures.js';

const operator = '/internal/operator';
const game = operator + '/games/castle-game';
const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };

it('serves the last release while a broken build is checked, then restores it if a new live release fails', async () => {
  const { deps, operations, runtime } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  setReleaseRuntime(deps, { ...runtime, source: new FsBaseDocSource(deps.config.gamesRoot) });
  const { app } = await makeApp(deps);

  async function upload(gitSha: string, bad = false) {
    const dir = builtFiles();
    if (bad) writeFileSync(join(dir, 'assets/main.js'), "throw new Error('Cannot start the level');\n");
    const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);
    const checks = await app.request(`${game}/publish-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        gitSha,
        artifactSha256: createHash('sha256').update(archive).digest('hex'),
        surface: 'game',
        sizes: [],
        checks: [
          { name: 'pnpm run build', result: 'passed' },
          { name: 'pnpm run test', result: 'passed' },
        ],
      }),
    });
    expect(checks.status).toBe(201);
    const { id } = (await checks.json()) as { id: string };
    const staged = await app.request(`${game}/builds`, {
      method: 'POST',
      headers: { ...headers, 'x-gm-sha': gitSha, 'x-gm-check-id': id, 'content-type': 'application/gzip' },
      body: archive,
    });
    const body = (await staged.json()) as { buildId: string; publishResult: string };
    expect(staged.status, JSON.stringify(body)).toBe(201);
    return body;
  }

  const live = async () => {
    const response = await app.request(`/api/v1/games/${ids.game}/published`, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    const { releaseId, buildId } = (await response.json()) as { releaseId: string; buildId: string };
    return { releaseId, buildId };
  };
  const headRev = () => deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!.headRev;
  const verdict = (buildId: string, result: 'passed' | 'failed', releaseId?: string, designRev = headRev()) =>
    app.request(`${game}/builds/${buildId}/release-check`, {
      method: 'POST',
      headers,
      body: JSON.stringify(releaseId ? { result, releaseId } : { result, designRev }),
    });
  const authorizePublic = async (buildId: string) => {
    const response = await app.request('/api/v1/artifacts/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
    return (await response.json()) as { allowed: boolean };
  };
  const reviewGaps = async () => {
    const response = await app.request(`${operator}/prototype-review-gaps`, { headers });
    expect(response.status).toBe(200);
    return ((await response.json()) as { gaps: { buildId: string }[] }).gaps.map((gap) => gap.buildId);
  };

  await upload('1'.repeat(40));
  const first = await live();
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  const bad = await upload('2'.repeat(40), true);
  expect(bad.publishResult).toBe('pending');
  expect(await reviewGaps()).not.toContain(bad.buildId);
  expect(await live()).toEqual(first);
  expect(await authorizePublic(bad.buildId)).toEqual({ allowed: false });
  const candidate = `${game}/builds/${bad.buildId}`;
  expect((await app.request(`${candidate}/access`, { method: 'POST', headers })).status).toBe(404);
  expect((await app.request(`${candidate}/files/manifest.json`)).status).toBe(401);
  const validProof = createArtifactProofVerifier(deps.config.artifactProofSecret!);
  const manifestPath = `/h/${ids.game}/${bad.buildId}/manifest.json`;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (input, init) => {
    const url = new URL(input as URL);
    const proof = new Headers(init?.headers).get('x-ogm-artifact-proof') ?? '';
    expect(url.href).toBe(`${deps.config.gamesOrigin}${manifestPath}`);
    expect(validProof(proof, init?.method ?? '', manifestPath)).toBe(true);
    return Response.json(manifest());
  });
  try {
    const artifact = await app.request(`${candidate}/files/manifest.json`, { headers });
    expect(artifact.status).toBe(200);
    expect(await artifact.json()).toEqual(manifest());
  } finally {
    fetch.mockRestore();
  }
  expect(await (await publish(app, bad.buildId)).json()).toEqual({ error: 'release_check_required' });
  expect((await app.request(`${game}/builds/${bad.buildId}/release-check`, { method: 'POST' })).status).toBe(401);
  expect(await (await verdict(bad.buildId, 'passed', undefined, headRev() + 1)).json()).toMatchObject({
    publishResult: 'pending',
  });
  expect(await (await verdict(bad.buildId, 'failed', undefined, headRev() - 1)).json()).toMatchObject({
    publishResult: 'pending',
  });
  const inventory = await app.request(`${operator}/release-checks`, { headers });
  expect(await inventory.json()).toMatchObject({
    candidates: [{ buildId: bad.buildId, designRev: headRev() }],
    rejected: [],
  });
  expect(await (await verdict(bad.buildId, 'failed')).json()).toMatchObject({ publishResult: 'failed' });
  expect(await reviewGaps()).not.toContain(bad.buildId);
  expect(await (await verdict(bad.buildId, 'passed')).json()).toMatchObject({ publishResult: 'failed' });
  expect(await (await publish(app, bad.buildId)).json()).toEqual({ error: 'release_check_failed' });
  expect(await live()).toEqual(first);

  const superseded = await upload('3'.repeat(40));
  expect(superseded.publishResult).toBe('pending');
  const next = await upload('4'.repeat(40));
  expect(next.publishResult).toBe('pending');
  expect(
    deps.db.select().from(schema.publishChecks).where(eq(schema.publishChecks.buildId, superseded.buildId)).get(),
  ).toMatchObject({ publishResult: 'skipped' });
  expect(await (await app.request(`${operator}/release-checks`, { headers })).json()).toMatchObject({
    candidates: [{ buildId: next.buildId }],
  });
  const entry = join(deps.config.gamesRoot, ids.game, next.buildId, 'index.html');
  const savedEntry = `${entry}.saved`;
  renameSync(entry, savedEntry);
  const lostArtifact = await verdict(next.buildId, 'passed');
  expect(lostArtifact.status).toBe(200);
  expect(await lostArtifact.json()).toMatchObject({ publishResult: 'pending' });
  expect(await (await app.request(`${operator}/release-checks`, { headers })).json()).toMatchObject({
    candidates: [{ buildId: next.buildId, designRev: headRev(), playPassed: false }],
    rejected: [{ buildId: bad.buildId }],
  });
  renameSync(savedEntry, entry);
  expect(await live()).toEqual(first);
  expect(await (await verdict(next.buildId, 'passed')).json()).toMatchObject({ publishResult: 'published' });
  expect(await reviewGaps()).toContain(next.buildId);
  const second = await live();
  expect(second.buildId).toBe(next.buildId);
  expect(await (await verdict(first.buildId, 'failed', second.releaseId)).json()).toMatchObject({
    publishResult: 'skipped',
  });
  expect(await live()).toEqual(second);

  const newest = await upload('5'.repeat(40));
  expect(await (await verdict(newest.buildId, 'passed')).json()).toMatchObject({ publishResult: 'published' });
  const third = await live();
  expect(recentlySupersededBuild(deps, ids.game, second.buildId, Date.parse(now))).toBe(true);
  expect(await (await verdict(second.buildId, 'failed', second.releaseId)).json()).toMatchObject({
    publishResult: 'failed',
  });
  expect(recentlySupersededBuild(deps, ids.game, second.buildId, Date.parse(now))).toBe(false);
  expect(await live()).toEqual(third);
  deps.db
    .update(schema.builds)
    .set({ createdAt: new Date(Date.parse(now) - 1000).toISOString() })
    .where(eq(schema.builds.id, bad.buildId))
    .run();
  expect(await (await app.request(`${operator}/release-checks`, { headers })).json()).toMatchObject({
    rejected: [{ buildId: second.buildId }],
  });
  const exactRejection = await app.request(`${operator}/release-checks?rejectedBuildId=${bad.buildId}`, { headers });
  expect(exactRejection.status).toBe(200);
  expect(await exactRejection.json()).toMatchObject({ rejected: [{ buildId: bad.buildId }] });
  const final = await upload('6'.repeat(40));
  expect(await (await verdict(final.buildId, 'passed')).json()).toMatchObject({ publishResult: 'published' });
  const fourth = await live();
  // Existing last-good releases are still subject to today's policy when used for recovery.
  runtime.checkRights = async (artifactPath) =>
    artifactPath.endsWith('/' + third.buildId) ? [{ code: 'rights', detail: 'Rights were withdrawn' }] : [];
  setReleaseRuntime(deps, { ...runtime, source: new FsBaseDocSource(deps.config.gamesRoot) });
  expect(await (await verdict(fourth.buildId, 'failed', fourth.releaseId)).json()).toEqual({
    publishResult: 'failed',
    buildId: fourth.buildId,
    releaseId: first.releaseId,
    rolledBack: true,
  });
  expect(await (await verdict(fourth.buildId, 'failed', fourth.releaseId)).json()).toMatchObject({
    publishResult: 'failed',
  });
  expect(await live()).toEqual(first);
  expect(await authorizePublic(second.buildId)).toEqual({ allowed: false });
  expect(recentlySupersededBuild(deps, ids.game, third.buildId, Date.parse(now))).toBe(false);
  const healthEvents = deps.db.select().from(schema.gameHealthReleaseEvents).orderBy(schema.gameHealthReleaseEvents.id);
  expect(healthEvents.all().slice(-2)).toMatchObject([
    { releaseId: fourth.releaseId, buildId: fourth.buildId },
    { releaseId: first.releaseId, buildId: first.buildId },
  ]);
  expect(operations.map((operation) => operation.kind)).toEqual(['release', 'release', 'release', 'release']);

  // The next healthy publish replaces the restored release and does not give a skipped release a new grace window.
  const replacement = await upload('7'.repeat(40));
  expect(await (await verdict(replacement.buildId, 'passed')).json()).toMatchObject({ publishResult: 'published' });
  expect(recentlySupersededBuild(deps, ids.game, first.buildId, Date.parse(now))).toBe(true);
  expect(recentlySupersededBuild(deps, ids.game, third.buildId, Date.parse(now))).toBe(false);
});

it('backfills changed design on the same build and rehearses the effective player snapshot', async () => {
  const { deps, source } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const design = join(deps.config.gamesRoot, ids.game, ids.build, 'design');
  mkdirSync(design, { recursive: true });
  writeFileSync(join(design, 'design.json'), JSON.stringify(designDoc()));
  installUsers(deps, [
    { kind: 'user', userId: 'u-player', platformRole: 'none', capability: 'player', email: 'player@example.test' },
  ]);
  const { app } = await makeApp(deps);
  expect((await publish(app)).status).toBe(201);
  const edit = (id: string, rev: number, value: number) => {
    deps.sqlite
      .prepare(
        `INSERT INTO design_transactions
        (id, game_id, branch_id, rev, base_rev, lease_token, actor, kind, label, base_build_id,
         commands_json, patches_json, inverse_json, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, 'manual', 'Adjust gravity', ?, ?, ?, '[]', ?)`,
      )
      .run(
        id,
        ids.game,
        ids.main,
        rev,
        rev - 1,
        ids.user,
        ids.build,
        JSON.stringify([{ op: 'set', control: 'world.gravity', targets: 'global', value }]),
        JSON.stringify([{ op: 'replace', path: ['globals', 'world.gravity'], value }]),
        now,
      );
    deps.db.update(schema.branches).set({ headRev: rev }).where(eq(schema.branches.id, ids.main)).run();
  };
  edit(ids.tx1, 1, 3);

  const playerPath = `/api/v1/games/${ids.game}/branches/main/design`;
  const current = async () => (await app.request(playerPath, { headers: asUser('u-player') })).json();
  const before = await current();
  expect(before).toMatchObject({ rev: 1, doc: { globals: { 'world.gravity': 3 } } });
  const exactDesign = `${game}/builds/${ids.build}/release-design`;
  expect((await app.request(`${exactDesign}?rev=0`, { headers })).status).toBe(409);
  expect(await (await app.request(`${exactDesign}?rev=1`, { headers })).json()).toMatchObject({
    designRev: 1,
    doc: { globals: { 'world.gravity': 3 } },
  });
  const backfill = operator + '/release-checks/backfill';
  expect(await (await app.request(backfill, { headers })).json()).toMatchObject({
    ready: false,
    games: [
      { buildId: ids.build, releaseBuildId: ids.build, designRev: 1, releaseDesignRev: 0, status: 'needs_backfill' },
    ],
  });
  expect(await (await app.request(backfill, { method: 'POST', headers })).json()).toMatchObject({
    ready: true,
    games: [{ designRev: 1, releaseDesignRev: 1, status: 'ready' }],
  });
  deps.config.artifactReleaseGate = true;
  expect(await current()).toEqual(before);

  // A manually released revision of the same build is checked again, and can roll back to its earlier design.
  deps.config.gameReleaseCheck = true;
  edit(ids.tx2, 2, 6);
  expect(await (await publish(app)).json()).toEqual({ error: 'release_check_required' });
  const report = (body: object, buildId: string = ids.build) =>
    app.request(`${game}/builds/${buildId}/release-check`, { method: 'POST', headers, body: JSON.stringify(body) });
  expect(await (await report({ result: 'passed', designRev: 2 })).json()).toMatchObject({ publishResult: 'skipped' });
  const release = (await (await publish(app)).json()) as { id: string };
  expect(await current()).toMatchObject({ rev: 2, doc: { globals: { 'world.gravity': 6 } } });
  const rollback = await report({ result: 'failed', releaseId: release.id });
  expect(await rollback.json()).toMatchObject({ publishResult: 'failed', rolledBack: true });
  expect(await current()).toEqual(before);
  expect(await (await publish(app)).json()).toEqual({ error: 'release_check_failed' });

  insertBuild(deps, source, { id: ids.build2 });
  deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
  const { headRev } = deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!;
  expect(await (await publish(app, ids.build2)).json()).toEqual({ error: 'release_check_required' });
  expect(await (await report({ result: 'passed', designRev: headRev }, ids.build2)).json()).toMatchObject({
    publishResult: 'skipped',
  });
  const replacement = await publish(app, ids.build2);
  expect(replacement.status, await replacement.text()).toBe(201);
  expect(recentlySupersededBuild(deps, ids.game, ids.build, Date.parse(now))).toBe(true);
});

it('backfills the current playable build for a private coming-soon game without changing access', async () => {
  const { deps, source, operations } = setup();
  const { app } = await makeApp(deps);
  deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, ids.game)).run();
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  deps.db
    .insert(schema.publishChecks)
    .values({
      id: 'pc_private',
      gameId: ids.game,
      buildId: ids.build,
      gitSha: sha,
      surface: 'game',
      sizesJson: '[]',
      checksJson: '[]',
      result: 'passed',
      publishResult: 'skipped_private',
      createdAt: now,
    })
    .run();
  const inventory = () => app.request(operator + '/release-checks', { headers });
  expect(await (await inventory()).json()).toMatchObject({
    skipped: [{ gameId: ids.game, buildId: ids.build, gitSha: sha }],
  });
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  expect(await (await inventory()).json()).toMatchObject({ skipped: [] });
  deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, ids.game)).run();

  const path = operator + '/release-checks/backfill';
  const preview = await app.request(path, { headers });
  expect(await preview.json()).toMatchObject({
    ready: false,
    games: [{ gameId: ids.game, buildId: ids.build, releaseId: null, status: 'needs_backfill' }],
  });
  expect(operations).toHaveLength(0);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await app.request(path, { method: 'POST', headers });
    expect(await result.json()).toMatchObject({
      ready: true,
      games: [{ gameId: ids.game, releaseBuildId: ids.build, status: 'ready' }],
    });
  }
  expect(operations.map((operation) => operation.kind)).toEqual(['release']);
  expect(deps.db.select().from(schema.gameHealthReleaseEvents).all()).toEqual([]);
  expect(deps.db.select().from(schema.games).get()).toMatchObject({
    visibility: 'private',
    releaseState: 'coming_soon',
  });
});
