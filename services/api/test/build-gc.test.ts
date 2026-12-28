import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { type CachePlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { blobPath, buildDir } from '@ogm/games-host/layout';
import { describe, expect, it } from 'vitest';

import { buildRetention } from '../src/releases/gc.js';
import {
  builderHeaders,
  hash,
  ids,
  insertBuild,
  insertManualTransaction,
  now,
  publish,
  setup,
  sha,
} from './release-fixtures.js';
import { makeApp } from './helpers.js';

function plan(sha256: string, url: string, bytes: number): CachePlan {
  const totals = {
    desktop: {
      boot: { bytes: 0, files: 0 },
      ready: { bytes, files: 1 },
      stream: { bytes: 0, files: 0 },
    },
    mobile: {
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    },
    low: {
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    },
  };
  return {
    version: 1,
    gameId: ids.game,
    buildId: '',
    built: '2026-11-02T20:00:00.000Z',
    sdkVersion: '1.0.0',
    tiers: ['desktop'],
    entries: [{ sha256, url, bytes, kind: 'sprite', phase: 'ready', tiers: ['*'] }],
    totals,
  };
}

function writeBuildPlan(root: string, buildId: string, value: CachePlan): void {
  const directory = buildDir(root, ids.game, buildId);
  mkdirSync(join(directory, 'assets'), { recursive: true });
  writeFileSync(join(directory, 'assets', 'cache-plan.json'), JSON.stringify({ ...value, buildId }));
}

describe('build artifact collection', () => {
  it('refuses release-backed builds and collects only blobs no present build references', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source);
    insertBuild(deps, source, { id: ids.build2, createdAt: '2026-11-02T20:31:00.000Z' });
    const sharedHash = 'a'.repeat(64);
    const uniqueHash = 'b'.repeat(64);
    const sharedFile = `${sharedHash}.png`;
    const uniqueFile = `${uniqueHash}.png`;
    mkdirSync(join(deps.config.gamesRoot, '_a'), { recursive: true });
    writeFileSync(blobPath(deps.config.gamesRoot, sharedFile), 'shared');
    writeFileSync(blobPath(deps.config.gamesRoot, uniqueFile), 'unique');
    writeBuildPlan(deps.config.gamesRoot, ids.build, plan(sharedHash, `/a/${sharedFile}`, 6));
    writeBuildPlan(deps.config.gamesRoot, ids.build2, plan(uniqueHash, `/a/${uniqueFile}`, 6));
    const { app } = await makeApp(deps);
    expect((await publish(app, ids.build)).status).toBe(201);

    const refused = await app.request(`/internal/builds/${ids.build}`, {
      method: 'PATCH',
      headers: builderHeaders,
      body: JSON.stringify({ artifact: 'gc' }),
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'build_referenced' });
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, ids.build))).toBe(true);

    const collected = await app.request(`/internal/builds/${ids.build2}`, {
      method: 'PATCH',
      headers: builderHeaders,
      body: JSON.stringify({ artifact: 'gc' }),
    });
    expect(collected.status).toBe(200);
    expect(await collected.json()).toMatchObject({ id: ids.build2, artifact: 'gc' });
    expect(deps.db.select({ artifact: schema.builds.artifact }).from(schema.builds).all()).toEqual([
      { artifact: 'present' },
      { artifact: 'gc' },
    ]);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, ids.build2))).toBe(false);
    expect(existsSync(blobPath(deps.config.gamesRoot, sharedFile))).toBe(true);
    expect(existsSync(blobPath(deps.config.gamesRoot, uniqueFile))).toBe(false);

    const republish = await publish(app, ids.build2);
    expect(republish.status).toBe(409);
    expect(await republish.json()).toEqual({ error: 'artifact_missing' });
  });
});

type Deps = ReturnType<typeof setup>['deps'];
const old = (minute: number) => `2026-11-02T20:${String(minute).padStart(2, '0')}:00.000Z`;

/** A stored build whose folder holds about 1 KB, so a byte budget picks a known number of builds. */
function storedBuild(deps: Deps, source: Parameters<typeof insertBuild>[1], id: string, minute: number): string {
  insertBuild(deps, source, { id, createdAt: old(minute) });
  writeFileSync(join(buildDir(deps.config.gamesRoot, ids.game, id), 'game.js'), 'x'.repeat(1000));
  return id;
}

function card(deps: Deps, buildId: string, answer: { verdict?: string; consumed?: boolean; link?: boolean } = {}) {
  const media = answer.link
    ? [{ kind: 'video', ref: `https://app.example.test/play?build=${buildId}&scenario=boss` }]
    : [{ kind: 'build', ref: buildId, scenario: 'boss' }];
  deps.sqlite
    .prepare(
      `INSERT INTO review_rounds (id, game_id, track, phase, category, round, ticket, sha, media, posted_at,
         verdict, verdict_at, verdict_source, consumed_by_run, consumed_at)
       VALUES (?, ?, 'main', 'build', 'gameplay', ?, '2331', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `rr_${buildId}`,
      ids.game,
      (deps.sqlite.prepare('SELECT count(*) AS n FROM review_rounds').get() as { n: number }).n + 1,
      sha,
      JSON.stringify(media),
      now,
      answer.verdict ?? null,
      answer.verdict ? now : null,
      answer.verdict ? 'preview' : null,
      answer.consumed ? 'run_1' : null,
      answer.consumed ? now : null,
    );
}

const references: [string, (deps: Deps, buildId: string) => void][] = [
  ['open review card', (deps, id) => card(deps, id)],
  ['answered card not yet consumed', (deps, id) => card(deps, id, { verdict: 'needs_work' })],
  ['open card that links the build', (deps, id) => card(deps, id, { link: true })],
  [
    'publish check record',
    (deps, id) =>
      deps.sqlite
        .prepare(
          `INSERT INTO publish_checks (id, game_id, git_sha, build_id, surface, sizes_json, checks_json, result, created_at)
           VALUES ('pc_1', ?, ?, ?, 'game', '[]', '[]', 'passed', ?)`,
        )
        .run(ids.game, sha, id, now),
  ],
  [
    'play-check record',
    (deps, id) =>
      deps.db
        .insert(schema.appMeta)
        .values({ key: `play-check:${id}`, value: '{}' })
        .run(),
  ],
  [
    'held review round',
    (deps, id) =>
      deps.db
        .insert(schema.appMeta)
        .values({ key: `review:play-wait:${id}`, value: '{}' })
        .run(),
  ],
  [
    'named snapshot',
    (deps, id) =>
      deps.sqlite
        .prepare(
          `INSERT INTO play_snapshots (id, game_id, build_id, save_schema_version, payload, name, author_id, created_at)
           VALUES ('snap_1', ?, ?, 1, '{}', 'boss fight', ?, ?)`,
        )
        .run(ids.game, id, ids.user, now),
  ],
  [
    'branch head',
    (deps, id) => deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(id, ids.main),
  ],
  [
    'pending design reapply',
    (deps, id) => {
      deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run('build_head', ids.main);
      deps.sqlite
        .prepare(
          `INSERT INTO reapply_reports (game_id, branch_id, from_build_id, to_build_id, report_json, computed_at)
           VALUES (?, ?, 'build_head', ?, '{}', ?)`,
        )
        .run(ids.game, ids.main, id, now);
    },
  ],
  [
    'bug report',
    (deps, id) =>
      deps.sqlite
        .prepare(
          `INSERT INTO reports (id, game_id, build_hash, signature, route, reproduction, reporter_id, created_at)
           VALUES ('r_1', ?, ?, 'sig', 'stored', 'not_reproducible', ?, ?)`,
        )
        .run(ids.game, id, ids.user, now),
  ],
  [
    'open room',
    (deps, id) =>
      deps.sqlite
        .prepare(
          `INSERT INTO rooms (id, game_id, branch_id, build_id, owner_id, created_at) VALUES ('room_1', ?, ?, ?, ?, ?)`,
        )
        .run(ids.game, ids.main, id, ids.user, now),
  ],
  [
    'save revision',
    (deps, id) => {
      deps.sqlite.pragma('foreign_keys = OFF');
      deps.sqlite
        .prepare(
          `INSERT INTO save_revisions (user_id, game_id, slot_id, revision, branch_id, build_id, save_schema_version,
             payload, sha256, device_id, client_seq, reason, created_at)
           VALUES (?, ?, 'auto', 1, ?, ?, 1, x'00', ?, 'device', 0, 'pause', ?)`,
        )
        .run(ids.user, ids.game, ids.main, id, hash, now);
      deps.sqlite.pragma('foreign_keys = ON');
    },
  ],
];

describe('build retention (#2331)', () => {
  it('keeps an old build an open card uses while unreferenced builds over budget are collected', async () => {
    const { deps, source } = setup();
    const carded = storedBuild(deps, source, 'build_old_card', 1);
    const oldest = storedBuild(deps, source, 'build_old_a', 2);
    const older = storedBuild(deps, source, 'build_old_b', 3);
    const newest = storedBuild(deps, source, 'build_new', 4);
    card(deps, carded);
    const { app } = await makeApp(deps);
    const run = async (apply?: boolean) => {
      const response = await app.request('/internal/builds/retention', {
        method: 'POST',
        headers: builderHeaders,
        body: JSON.stringify({ budgetBytes: 2100, ...(apply === undefined ? {} : { apply }) }),
      });
      expect(response.status).toBe(200);
      return (await response.json()) as Awaited<ReturnType<typeof buildRetention>>;
    };
    const actions = (report: Awaited<ReturnType<typeof buildRetention>>) =>
      Object.fromEntries(report.lines.map((line) => [line.buildId, [line.action, line.why]]));

    const dry = await run();
    expect(dry.apply).toBe(false);
    expect(actions(dry)).toEqual({
      [carded]: ['keep', 'open review card'],
      [oldest]: ['collect', 'unreferenced, oldest over budget'],
      [older]: ['collect', 'unreferenced, oldest over budget'],
      [newest]: ['keep', ''],
    });
    for (const id of [carded, oldest, older, newest])
      expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, id))).toBe(true);

    const applied = await run(true);
    expect(actions(applied)).toMatchObject({
      [oldest]: ['collected', 'unreferenced, oldest over budget'],
      [older]: ['collected', 'unreferenced, oldest over budget'],
    });
    expect(applied.remainingBytes).toBeLessThanOrEqual(2100);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, carded))).toBe(true);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, newest))).toBe(true);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, oldest))).toBe(false);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, older))).toBe(false);
  });

  it.each(references)('never collects a build referenced by: %s', async (_name, reference) => {
    const { deps, source } = setup();
    const id = storedBuild(deps, source, 'build_referenced', 1);
    reference(deps, id);
    const { app } = await makeApp(deps);

    const report = await buildRetention(deps, { budgetBytes: 1, apply: true });
    expect(report.lines).toMatchObject([{ buildId: id, action: 'keep' }]);
    expect(report.lines[0]!.why).not.toBe('');
    const patch = await app.request(`/internal/builds/${id}`, {
      method: 'PATCH',
      headers: builderHeaders,
      body: JSON.stringify({ artifact: 'gc' }),
    });
    expect(patch.status).toBe(409);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, id))).toBe(true);
  });

  it('keeps a build that is still building', async () => {
    const { deps, source } = setup();
    const id = storedBuild(deps, source, 'build_building', 1);
    deps.sqlite.prepare("UPDATE builds SET status = 'building' WHERE id = ?").run(id);

    const report = await buildRetention(deps, { budgetBytes: 1, apply: true });
    expect(report.lines).toMatchObject([{ buildId: id, action: 'keep', why: 'still building' }]);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, id))).toBe(true);
  });

  it('collects a build only a consumed card, design history or a stale reapply report names', async () => {
    const { deps, source } = setup();
    const id = storedBuild(deps, source, 'build_closed_card', 1);
    card(deps, id, { verdict: 'approved', consumed: true });
    insertManualTransaction(deps, { id: ids.tx1, rev: 1, label: 'edit', buildId: id });
    deps.sqlite
      .prepare(
        `INSERT INTO reapply_reports (game_id, branch_id, from_build_id, to_build_id, report_json, computed_at)
         VALUES (?, ?, ?, 'build_later', '{}', ?), (?, ?, 'build_gone', ?, '{}', ?)`,
      )
      .run(ids.game, ids.main, id, now, ids.game, ids.main, id, now);

    const report = await buildRetention(deps, { budgetBytes: 1, apply: true });
    expect(report.lines).toMatchObject([{ buildId: id, action: 'collected' }]);
    expect(existsSync(buildDir(deps.config.gamesRoot, ids.game, id))).toBe(false);
  });

  it('rejects a missing or zero budget', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    for (const body of [{}, { budgetBytes: 0 }]) {
      const response = await app.request('/internal/builds/retention', {
        method: 'POST',
        headers: builderHeaders,
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
  });
});
