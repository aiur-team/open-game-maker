import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { recentlySupersededBuild } from '../../src/artifacts/published.js';
import { setPaidApisDuringGameplay } from '../../src/gameplay/policy.js';
import { createPublishJob } from '../../src/operator/publish.js';
import { recordReleaseCheck, releaseFailed } from '../../src/releases/release-check-store.js';
import type { RightsReason } from '../../src/releases/rights.js';
import { setReleaseRuntime } from '../../src/releases/routes.js';
import { asUser, INTERNAL_TOKEN, makeApp } from '../helpers.js';
import { ids, insertBuild, insertManualTransaction, now, publish, setup, sha } from '../release-fixtures.js';

const storageFault = vi.hoisted(() => ({ path: '' }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    realpath: new Proxy(fs.realpath, {
      apply(target, receiver, args) {
        if (args[0] === storageFault.path)
          return Promise.reject(Object.assign(new Error('fixture storage temporarily unavailable'), { code: 'EIO' }));
        return Reflect.apply(target, receiver, args);
      },
    }),
  };
});

const operatorHeaders = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
const creatorHeaders = { ...asUser(ids.user), 'content-type': 'application/json' };
const releaseCheckPath = (buildId: string) => `/internal/operator/games/${ids.game}/builds/${buildId}/release-check`;

function pauseRightsCheck(reasons: RightsReason[] = []) {
  const checking = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  return {
    started: checking.promise,
    resume: resume.resolve,
    checkRights: async () => {
      checking.resolve();
      await resume.promise;
      return reasons;
    },
  };
}

function queueCandidate(
  { deps, source }: Pick<ReturnType<typeof setup>, 'deps' | 'source'>,
  state: 'done' | 'cancelled' | 'failed' = 'done',
) {
  insertBuild(deps, source, { id: ids.build2 });
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const jobId = createPublishJob(deps, game, sha);
  deps.db.update(schema.jobs).set({ state }).where(eq(schema.jobs.id, jobId)).run();
  deps.db.update(schema.builds).set({ jobId }).where(eq(schema.builds.id, ids.build2)).run();
  deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
  deps.db
    .insert(schema.publishChecks)
    .values({
      id: 'pc_policy_race',
      gameId: ids.game,
      buildId: ids.build2,
      gitSha: sha,
      surface: 'game',
      sizesJson: '[]',
      checksJson: '[]',
      result: 'passed',
      publishResult: 'pending',
      createdAt: now,
    })
    .run();
  recordReleaseCheck(deps, ids.build2, 'pending');
}

it('rechecks listed asset policy if visibility changes during automatic promotion', async () => {
  const { deps, runtime, source } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const initial = await publish(app);
  expect(initial.status).toBe(201);
  const { id: initialReleaseId } = (await initial.json()) as { id: string };

  queueCandidate({ deps, source });
  writeFileSync(
    join(deps.config.gamesRoot, ids.game, ids.build2, 'assets.lock.json'),
    JSON.stringify({ assets: [{ id: 'restricted-fixture', rights: { redistribution: 'none' } }] }),
  );
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const rights = pauseRightsCheck();
  setReleaseRuntime(deps, { ...runtime, checkRights: rights.checkRights });
  const verdict = () =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'passed', designRev: 0 }),
    });
  const inFlight = Promise.resolve(verdict());
  expect(await Promise.race([rights.started, inFlight])).toBeUndefined();
  const listed = await Promise.resolve(
    app.request(`/api/v1/games/${ids.game}`, {
      method: 'PATCH',
      headers: creatorHeaders,
      body: JSON.stringify({ visibility: 'listed' }),
    }),
  ).finally(rights.resume);
  expect(listed.status).toBe(200);
  const pending = await inFlight;
  expect(pending.status).toBe(200);
  expect(await pending.json()).toMatchObject({ publishResult: 'pending' });

  expect(await (await verdict()).json()).toMatchObject({ publishResult: 'failed' });
  expect(await (await verdict()).json()).toMatchObject({ publishResult: 'failed' });
  const inventory = await app.request('/internal/operator/release-checks', { headers: operatorHeaders });
  expect(await inventory.json()).toMatchObject({ rejected: [{ buildId: ids.build2 }] });
  expect(deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()?.publishedReleaseId).toBe(
    initialReleaseId,
  );
});

it('retries a rights refusal made under a superseded repository visibility', async () => {
  const { deps, runtime, source } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  expect((await publish(app)).status).toBe(201);
  queueCandidate({ deps, source });
  deps.db.update(schema.games).set({ repoVisibility: 'public' }).where(eq(schema.games.id, ids.game)).run();
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const rights = pauseRightsCheck([{ code: 'rights', path: 'assets.lock.json', detail: 'Private use only' }]);
  setReleaseRuntime(deps, {
    ...runtime,
    checkRights: (_, visibility) => (visibility === 'public' ? rights.checkRights() : Promise.resolve([])),
  });
  const verdict = () =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'passed', designRev: 0 }),
    });
  const inFlight = Promise.resolve(verdict());
  try {
    expect(await Promise.race([rights.started, inFlight])).toBeUndefined();
    deps.db.update(schema.games).set({ repoVisibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
  } finally {
    rights.resume();
  }
  expect(await (await inFlight).json()).toMatchObject({ publishResult: 'pending' });
  expect(await (await verdict()).json()).toMatchObject({ publishResult: 'published' });
});

it('keeps an automatic candidate pending if paid gameplay is disabled during its release commit', async () => {
  const { deps, source, runtime } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const initial = await publish(app);
  expect(initial.status).toBe(201);
  const { id: initialId } = (await initial.json()) as { id: string };
  queueCandidate({ deps, source });
  writeFileSync(join(deps.config.gamesRoot, ids.game, ids.build2, 'provider.js'), '// api.openai.com\n');
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  setPaidApisDuringGameplay(deps.db, true);

  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  setReleaseRuntime(deps, {
    ...runtime,
    commit: {
      execute: async (op) => {
        started.resolve();
        await resume.promise;
        return runtime.commit.execute(op);
      },
    },
  });
  const verdict = () =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'passed', designRev: 0 }),
    });
  const inFlight = Promise.resolve(verdict());
  try {
    expect(await Promise.race([started.promise, inFlight])).toBeUndefined();
    setPaidApisDuringGameplay(deps.db, false);
  } finally {
    resume.resolve();
  }
  expect(await (await inFlight).json()).toMatchObject({ publishResult: 'pending' });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(initialId);
  expect(await (await verdict()).json()).toMatchObject({ publishResult: 'failed' });
});

it.each(['design', 'build'] as const)('does not reject a candidate after its %s is superseded', async (change) => {
  const { deps, source, commit } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const initial = await publish(app);
  expect(initial.status).toBe(201);
  const { id: initialId } = (await initial.json()) as { id: string };
  queueCandidate({ deps, source });
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  commit.mockImplementationOnce(async () => {
    started.resolve();
    await resume.promise;
    return { ok: false, verdict: { allowed: false, reasons: [{ code: 'pii', detail: 'edit the notes' }] } };
  });
  const verdict = (designRev: number) =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'passed', designRev }),
    });
  const inFlight = Promise.resolve(verdict(0));
  try {
    expect(await Promise.race([started.promise, inFlight])).toBeUndefined();
    if (change === 'design') {
      insertManualTransaction(deps, { id: ids.tx1, rev: 1, label: 'Update design', buildId: ids.build2 });
      deps.db.update(schema.branches).set({ headRev: 1 }).where(eq(schema.branches.id, ids.main)).run();
    } else {
      const newer = insertBuild(deps, source, { id: 'build_new_candidate' });
      deps.db.update(schema.branches).set({ latestBuildId: newer }).where(eq(schema.branches.id, ids.main)).run();
    }
  } finally {
    resume.resolve();
  }

  const response = await inFlight;
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ publishResult: change === 'design' ? 'pending' : 'skipped' });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(initialId);
  const inventory = await app.request('/internal/operator/release-checks', { headers: operatorHeaders });
  expect(await inventory.json()).toMatchObject({
    candidates: change === 'design' ? [{ buildId: ids.build2, designRev: 1, playPassed: false }] : [],
    rejected: [],
  });
  if (change === 'design') expect(await (await verdict(1)).json()).toMatchObject({ publishResult: 'published' });
});

it.each([
  ['gate error: TypeError', 'pending'],
  ['blocklist unavailable', 'pending'],
  ['github rate limited', 'pending'],
  ['main moved during design fold', 'pending'],
  ['file matches a non-redistributable asset', 'failed'],
] as const)('settles the source gate verdict "%s" as %s', async (detail, expected) => {
  const { deps, source, commit } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const initial = await publish(app);
  expect(initial.status).toBe(201);
  const { id: initialId } = (await initial.json()) as { id: string };
  queueCandidate({ deps, source });
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  deps.db.update(schema.games).set({ repoVisibility: 'public' }).where(eq(schema.games.id, ids.game)).run();
  insertManualTransaction(deps, {
    id: ids.tx1,
    rev: 1,
    label: 'Adjust gravity',
    buildId: ids.build2,
    commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value: 3 }],
  });
  deps.db.update(schema.branches).set({ headRev: 1 }).where(eq(schema.branches.id, ids.main)).run();
  commit.mockImplementationOnce(async (op) => {
    expect(op.kind).toBe('fold_design');
    return { ok: false, verdict: { allowed: false, reasons: [{ code: 'denylist', detail }] } };
  });
  const report = () =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'passed', designRev: 1 }),
    });

  expect(await (await report()).json()).toMatchObject({ publishResult: expected });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(initialId);
  const inventory = await app.request('/internal/operator/release-checks', { headers: operatorHeaders });
  const pending = expected === 'pending';
  expect(await inventory.json()).toMatchObject({
    candidates: pending ? [{ buildId: ids.build2, designRev: 1, playPassed: true }] : [],
    rejected: pending ? [] : [{ buildId: ids.build2 }],
  });
  expect(await (await report()).json()).toMatchObject({ publishResult: pending ? 'published' : 'failed' });
});

it('retries automatic recovery if paid gameplay is disabled during predecessor validation', async () => {
  const { deps, source, runtime } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  writeFileSync(join(deps.config.gamesRoot, ids.game, ids.build, 'provider.js'), '// api.openai.com\n');
  setPaidApisDuringGameplay(deps.db, true);
  const { app } = await makeApp(deps);
  expect((await publish(app)).status).toBe(201);
  const second = await publish(app, ids.build2);
  expect(second.status).toBe(201);
  const { id: secondId } = (await second.json()) as { id: string };
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const rights = pauseRightsCheck();
  setReleaseRuntime(deps, { ...runtime, checkRights: rights.checkRights });
  const verdict = () =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'failed', releaseId: secondId }),
    });
  const inFlight = Promise.resolve(verdict());
  try {
    expect(await Promise.race([rights.started, inFlight])).toBeUndefined();
    setPaidApisDuringGameplay(deps.db, false);
  } finally {
    rights.resume();
  }
  const pending = await inFlight;
  expect(pending.status).toBe(409);
  expect(await pending.json()).toEqual({ error: 'release_policy_changed' });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(secondId);

  expect(await (await verdict()).json()).toMatchObject({ publishResult: 'failed', rolledBack: false });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBeNull();
});

it('keeps source intact if a delayed health failure rules out the in-flight rollback target', async () => {
  const { deps, runtime, source, operations } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  const first = await publish(app);
  expect(first.status).toBe(201);
  const { id: failedReleaseId } = (await first.json()) as { id: string };
  expect((await publish(app, ids.build2)).status).toBe(201);
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const rights = pauseRightsCheck();
  setReleaseRuntime(deps, { ...runtime, checkRights: rights.checkRights });
  const inFlight = Promise.resolve(
    app.request(`/api/v1/games/${ids.game}/rollback`, {
      method: 'POST',
      headers: creatorHeaders,
      body: JSON.stringify({ releaseId: failedReleaseId }),
    }),
  );
  expect(await Promise.race([rights.started, inFlight])).toBeUndefined();
  const staleFailure = await Promise.resolve(
    app.request(releaseCheckPath(ids.build), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'failed', releaseId: failedReleaseId }),
    }),
  ).finally(rights.resume);
  expect(staleFailure.status).toBe(200);
  expect(await staleFailure.json()).toMatchObject({ publishResult: 'failed' });
  const refused = await inFlight;
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: 'release_check_failed' });
  expect(operations.map(({ kind }) => kind)).toEqual(['release', 'release']);
});

it.each(['release ID', 'candidate revision'])(
  'restores a usable predecessor when a newer tag still serves the snapshot that failed by %s',
  async (identity) => {
    const { deps, source } = setup();
    insertBuild(deps, source);
    const { app } = await makeApp(deps);
    const first = await publish(app);
    expect(first.status).toBe(201);
    const { id: firstReleaseId } = (await first.json()) as { id: string };
    deps.config.artifactReleaseGate = true;
    deps.config.gameReleaseCheck = true;
    queueCandidate({ deps, source });

    const report = (body: object) =>
      app.request(releaseCheckPath(ids.build2), {
        method: 'POST',
        headers: operatorHeaders,
        body: JSON.stringify(body),
      });
    const passed = await report({ result: 'passed', designRev: 0 });
    const observed = (await passed.json()) as { publishResult?: string; releaseId?: string };
    expect(observed).toMatchObject({ publishResult: 'published', releaseId: expect.any(String) });
    const retagged = await publish(app, ids.build2);
    expect(retagged.status).toBe(201);
    const { id: retaggedId } = (await retagged.json()) as { id: string };
    expect(retaggedId).not.toBe(observed.releaseId);

    const reportFailure = () =>
      report(
        identity === 'release ID'
          ? { result: 'failed', releaseId: observed.releaseId }
          : { result: 'failed', designRev: 0 },
      );
    const failing = await reportFailure();
    expect(await failing.json()).toMatchObject({
      publishResult: 'failed',
      rolledBack: true,
      releaseId: firstReleaseId,
    });
    expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(firstReleaseId);
    expect(releaseFailed(deps, retaggedId)).toBe(true);
    expect(await (await reportFailure()).json()).toMatchObject({ publishResult: 'failed' });
  },
);

it('revokes grace for a superseded build whose retagged snapshot was rejected', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  deps.db.update(schema.games).set({ releaseState: 'released' }).where(eq(schema.games.id, ids.game)).run();
  const { app } = await makeApp(deps);
  const first = await publish(app);
  expect(first.status).toBe(201);
  const { id: firstId } = (await first.json()) as { id: string };
  expect((await publish(app)).status).toBe(201);
  const current = await publish(app, ids.build2);
  expect(current.status).toBe(201);
  const { id: liveId } = (await current.json()) as { id: string };
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  const withinGrace = () => recentlySupersededBuild(deps, ids.game, ids.build, Date.parse(now));
  expect(withinGrace()).toBe(true);

  const verdict = await app.request(releaseCheckPath(ids.build), {
    method: 'POST',
    headers: operatorHeaders,
    body: JSON.stringify({ result: 'failed', releaseId: firstId }),
  });
  expect(await verdict.json()).toMatchObject({ publishResult: 'failed' });
  expect(withinGrace()).toBe(false);
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(liveId);
});

it('restores an earlier release after a different design revision of its build fails candidate QA', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  const first = await publish(app);
  expect(first.status).toBe(201);
  const { id: firstReleaseId } = (await first.json()) as { id: string };
  const second = await publish(app, ids.build2);
  expect(second.status).toBe(201);
  const { id: secondReleaseId } = (await second.json()) as { id: string };

  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  insertManualTransaction(deps, {
    id: ids.tx1,
    rev: 1,
    label: 'Adjust gravity',
    commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value: 3 }],
  });
  deps.db
    .update(schema.branches)
    .set({ headRev: 1, latestBuildId: ids.build2 })
    .where(eq(schema.branches.id, ids.main))
    .run();

  const report = (buildId: string, body: object) =>
    app.request(releaseCheckPath(buildId), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify(body),
    });
  expect(await (await publish(app)).json()).toEqual({ error: 'release_check_required' });
  expect(await (await report(ids.build, { result: 'failed', designRev: 1 })).json()).toMatchObject({
    publishResult: 'failed',
  });
  expect(await (await publish(app)).json()).toEqual({ error: 'release_check_failed' });
  expect(await (await report(ids.build2, { result: 'failed', releaseId: secondReleaseId })).json()).toMatchObject({
    publishResult: 'failed',
    rolledBack: true,
    releaseId: firstReleaseId,
  });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(firstReleaseId);
});

it('automatically promotes a repaired private build after the only release was withdrawn', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const initial = await publish(app);
  expect(initial.status).toBe(201);
  const { id: failedReleaseId } = (await initial.json()) as { id: string };
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const failure = await app.request(releaseCheckPath(ids.build), {
    method: 'POST',
    headers: operatorHeaders,
    body: JSON.stringify({ result: 'failed', releaseId: failedReleaseId }),
  });
  expect(await failure.json()).toMatchObject({ publishResult: 'failed', rolledBack: false });
  const game = () => deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get();
  expect(game()?.publishedReleaseId).toBeNull();

  queueCandidate({ deps, source });
  const repair = await app.request(releaseCheckPath(ids.build2), {
    method: 'POST',
    headers: operatorHeaders,
    body: JSON.stringify({ result: 'passed', designRev: 0 }),
  });
  expect(repair.status).toBe(200);
  const outcome = await repair.json();
  expect(outcome).toMatchObject({ publishResult: 'published', buildId: ids.build2 });
  expect(game()).toMatchObject({ visibility: 'private', publishedReleaseId: outcome.releaseId });
});

it('retries recovery when checking the last good artifact encounters a storage error', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  const first = await publish(app);
  expect(first.status).toBe(201);
  const { id: firstReleaseId } = (await first.json()) as { id: string };
  const second = await publish(app, ids.build2);
  expect(second.status).toBe(201);
  const { id: secondReleaseId } = (await second.json()) as { id: string };
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;

  const verdict = () =>
    app.request(releaseCheckPath(ids.build2), {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'failed', releaseId: secondReleaseId }),
    });
  const pointer = () => deps.db.select().from(schema.games).get()?.publishedReleaseId;
  storageFault.path = join(deps.config.gamesRoot, ids.game, ids.build);
  const temporarilyUnavailable = await Promise.resolve(verdict()).finally(() => {
    storageFault.path = '';
  });
  expect(temporarilyUnavailable.status).toBe(502);
  expect(await temporarilyUnavailable.json()).toEqual({ error: 'artifact_unavailable' });
  expect(pointer()).toBe(secondReleaseId);
  expect(releaseFailed(deps, secondReleaseId)).toBe(false);

  const recovered = await verdict();
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toMatchObject({
    publishResult: 'failed',
    rolledBack: true,
    releaseId: firstReleaseId,
  });
  expect(pointer()).toBe(firstReleaseId);
  expect(releaseFailed(deps, secondReleaseId)).toBe(true);
});

it.each(['passed', 'failed'])(
  'settles a superseded automatic candidate on a %s verdict and allows a later manual check',
  async (result) => {
    const { deps, source } = setup();
    insertBuild(deps, source);
    deps.config.artifactReleaseGate = true;
    deps.config.gameReleaseCheck = true;
    queueCandidate({ deps, source });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
    const { app } = await makeApp(deps);

    const report = (verdict: string) =>
      app.request(releaseCheckPath(ids.build2), {
        method: 'POST',
        headers: operatorHeaders,
        body: JSON.stringify({ result: verdict, designRev: 0 }),
      });
    const inventory = async () =>
      (await app.request('/internal/operator/release-checks', { headers: operatorHeaders })).json();
    expect(await (await report(result)).json()).toMatchObject({ publishResult: 'skipped' });
    expect(await (await report(result)).json()).toMatchObject({ publishResult: 'skipped' });
    expect(deps.db.select().from(schema.publishChecks).get()?.publishResult).toBe('skipped');
    expect(await inventory()).toMatchObject({ candidates: [], rejected: [] });

    expect(await (await publish(app, ids.build2)).json()).toEqual({ error: 'release_check_required' });
    expect(await inventory()).toMatchObject({ candidates: [{ buildId: ids.build2, designRev: 0 }] });
    expect(await (await report('passed')).json()).toMatchObject({ publishResult: 'skipped' });
    expect((await publish(app, ids.build2)).status).toBe(201);
  },
);

it('only checks a superseded build when it has an explicit historical publish request', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  queueCandidate({ deps, source });
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const { app } = await makeApp(deps);
  const inventory = async () =>
    (await app.request('/internal/operator/release-checks', { headers: operatorHeaders })).json();
  expect(await inventory()).toMatchObject({ candidates: [] });

  expect(await (await publish(app, ids.build2)).json()).toEqual({ error: 'release_check_required' });
  expect(deps.db.select().from(schema.publishChecks).get()?.publishResult).toBe('skipped');
  expect(await inventory()).toMatchObject({ candidates: [{ buildId: ids.build2, designRev: 0 }] });
});

it.each(['cancelled', 'failed'] as const)('does not promote a staged build from a %s job', async (state) => {
  const { deps, source, operations } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  queueCandidate({ deps, source }, state);
  const { app } = await makeApp(deps);

  const verdict = await app.request(releaseCheckPath(ids.build2), {
    method: 'POST',
    headers: operatorHeaders,
    body: JSON.stringify({ result: 'passed', designRev: 0 }),
  });
  expect(verdict.status).toBe(200);
  expect(await verdict.json()).toMatchObject({ publishResult: 'skipped' });
  expect(operations).toEqual([]);
  expect(deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()?.publishedReleaseId).toBeNull();
});
