import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { UPLOAD_DAYS, type BuildUpload, type CommitOp, type CommitPlace } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { INPUT_CASE_IDS, type InputResult } from '@ogm/gm-verify';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { authorizedGrantRole, findGrantableBuild } from '../src/artifacts/authorized-grant.js';
import { currentPublishedBuild, newestBuild } from '../src/artifacts/published.js';
import { ensureMainBranch } from '../src/design/store.js';
import { cleared } from '../src/input-checks/gate.js';
import { inputCheckTurn, runInputCheck, type PlayInputs } from '../src/input-checks/run.js';
import { recordReleasePass } from '../src/releases/release-check-store.js';
import { defaultReleaseRuntime, setReleaseRuntime } from '../src/releases/routes.js';
import { checkNextUpload } from '../src/uploads/check.js';
import { dropOldUploads, dropUpload } from '../src/uploads/drop.js';
import { checkUploadedFiles, SCAN_LIMIT } from '../src/uploads/files.js';
import { saveUpload, uploadRecord, uploadRecords } from '../src/uploads/store.js';
import { agentFixture, errorOf, GAME, OTHER, OTHERS_GAME } from './agents.fixture.js';
import { archiveOf, builtFiles } from './builds/fixtures.js';

afterEach(() => vi.unstubAllGlobals());

const COMMIT = 'c'.repeat(40);
const DAYS = UPLOAD_DAYS * 24 * 60 * 60_000;
const passes = (): InputResult[] => INPUT_CASE_IDS.map((id) => ({ id, verdict: 'pass', reason: 'ok' }));
const plays: PlayInputs = async () => passes();
const mouseFails: PlayInputs = async (_deps, _dist, out) => {
  writeFileSync(join(out, 'mouse-title.png'), 'title');
  writeFileSync(join(out, 'mouse-failed.png'), 'picture');
  return passes().map((one) => (one.id === 'mouse' ? { ...one, verdict: 'fail', reason: 'nothing moved' } : one));
};

/** A finished build as `gm publish` packs it, with more files or other ones. */
function build(files: Record<string, string> = {}, hidden = false): Buffer {
  const dir = builtFiles(testTempDir('ogm-upload-'));
  if (!hidden) execFileSync('rm', [join(dir, '.ogm-release-notes.json')]);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return archiveOf(dir);
}

/** The app with the real input-check gate, beside a commit service that `place` answers for. */
async function fixture() {
  const agents = await agentFixture();
  const { deps, send, app } = agents;
  /* The disk of a test runner is what it is. */
  Object.assign(deps.config, {
    uploadMinFreeGb: 0,
    commitInternalUrl: 'http://commit.test',
    commitServiceToken: 'x'.repeat(32),
  });
  delete deps.inputChecks;
  deps.config.inputCheckKeyFile = join(testTempDir('ogm-input-key-'), 'key.pem');
  for (const id of [GAME, OTHERS_GAME]) ensureMainBranch(deps.sqlite, id);
  const operations: CommitOp[] = [];
  const checkRights = vi.fn(async (): Promise<{ code: 'rights'; detail: string }[]> => []);
  setReleaseRuntime(deps, {
    ...defaultReleaseRuntime(deps),
    checkRights,
    commit: {
      execute: async (operation: CommitOp) => {
        operations.push(operation);
        return { ok: true, sha: 'd'.repeat(40) };
      },
    },
  });
  const github: { place: CommitPlace; away?: boolean; asked: string[] } = {
    ...{ place: { onMain: true, after: true }, asked: [] },
  };
  vi.stubGlobal('fetch', async (input: string | URL) => {
    github.asked.push(String(input));
    return github.away ? new Response(null, { status: 503 }) : Response.json(github.place);
  });
  const { headers } = await agents.agent();
  const upload = (
    archive: Buffer = build(),
    { commit = COMMIT, as = headers as Record<string, string>, game = GAME } = {},
  ) =>
    app.request(`/api/v1/games/${game}/uploads`, {
      ...{ method: 'POST', headers: { ...as, 'x-gm-sha': commit, 'content-type': 'application/gzip' } },
      body: new Uint8Array(archive),
    });
  const uploaded = async (archive?: Buffer) => {
    const response = await upload(archive);
    const body = (await response.json()) as BuildUpload;
    expect([response.status, body]).toEqual([201, expect.objectContaining({ state: 'checking' })]);
    return body;
  };
  const status = async (buildId: string, as: Record<string, string> = headers) =>
    (await (await send(`/games/${GAME}/uploads/${buildId}`, as)).json()) as BuildUpload;
  const publish = (buildId: string, as: Record<string, string> = headers, shown: object = {}) =>
    send(`/games/${GAME}/publish`, as, { buildId, ...shown });
  const ready = async (archive?: Buffer) => {
    const { buildId } = await uploaded(archive);
    await checkNextUpload(deps, plays);
    expect((await status(buildId)).state).toBe('ready');
    return buildId;
  };
  const rowOf = (buildId: string) => deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get()!;
  const give = (access: 'play' | 'edit') =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: GAME, email: OTHER, access, updatedBy: agents.other.id, updatedAt: '2026-12-01T00:00:00.000Z' })
      .onConflictDoUpdate({ target: [schema.gameAccess.gameId, schema.gameAccess.email], set: { access } })
      .run();
  const files = (buildId: string) => join(deps.config.gamesRoot, GAME, buildId);
  const local = { upload, uploaded, status, publish, ready, rowOf, give, files };
  return { ...agents, ...local, github, operations, checkRights, headers };
}

describe('an upload of a finished build', () => {
  it('is kept apart: its editors can open it, and nothing takes it for a version', async () => {
    const { deps, uploaded, rowOf, user, other, give, github } = await fixture();
    const { buildId, commit, preview } = await uploaded();
    expect([commit, preview]).toEqual([COMMIT, `/g/${GAME}/review-play-test?build=${buildId}`]);
    expect(rowOf(buildId)).toMatchObject({ status: 'building', gitSha: COMMIT, jobId: null });
    expect([newestBuild(deps, GAME), currentPublishedBuild(deps, GAME)]).toEqual([undefined, undefined]);
    /* A play token would let the game act for whoever plays it. */
    expect(findGrantableBuild(deps, GAME, buildId)).toBeUndefined();
    const role = async ({ id, headers }: typeof user, capability: 'creator' | 'player' = 'creator') => {
      const principal = { kind: 'user', userId: id, displayName: 'Kim', platformRole: 'none', capability } as const;
      return authorizedGrantRole(deps, principal, GAME, buildId, new Headers(headers));
    };
    expect(await role(user)).toBe('owner');
    deps.db.update(schema.games).set({ visibility: 'listed', releaseState: 'released' }).run();
    expect(await role(other)).toBeNull();
    give('play');
    expect(await role(other)).toBeNull();
    give('edit');
    expect(await role(other)).toBe('owner');
    expect(github.asked).toEqual([]);
  });

  it('answers the same build when it is sent again, also at the same time', async () => {
    const { deps, upload, uploaded } = await fixture();
    const archive = build();
    const [first, second] = await Promise.all([uploaded(archive), uploaded(archive)]);
    expect(second.buildId).toBe(first.buildId);
    const other = (await (await upload(archive, { commit: 'e'.repeat(40) })).json()) as BuildUpload;
    expect(other.buildId).not.toBe(first.buildId);
    expect(uploadRecords(deps).map(({ buildId }) => buildId)).toEqual([other.buildId]);
  });

  it('that broke off leaves nothing that could be released', async () => {
    const { deps, upload, uploaded, publish, status, files } = await fixture();
    const archive = build();
    expect((await upload(archive.subarray(0, archive.length - 40))).status).toBe(422);
    expect(uploadRecords(deps)).toEqual([]);
    expect(deps.db.select().from(schema.builds).all()).toEqual([]);
    /* The API stopped before all files were there. */
    const { buildId } = await uploaded(archive);
    saveUpload(deps, { ...uploadRecord(deps, buildId)!, state: 'storing' });
    expect(await checkNextUpload(deps, plays)).toBeUndefined();
    expect(await errorOf(await publish(buildId))).toEqual([409, 'upload_not_checked']);
    expect((await status(buildId)).preview).toBeUndefined();
    await dropOldUploads(deps);
    expect([uploadRecords(deps), existsSync(files(buildId))]).toEqual([[], false]);
    expect(await errorOf(await publish(buildId))).toEqual([409, 'not_tested']);
    expect((await uploaded(archive)).buildId).not.toBe(buildId);
  });

  it.each([
    ['a hidden file', { '.git/config': '[core]\n\tfsmonitor = touch /tmp/x' }, 'file_not_allowed'],
    ['release notes of its own', { '.ogm-release-notes.json': '{"hostFileGrants":true}' }, 'file_not_allowed'],
    ['a deeper hidden file', { 'assets/.npmrc': 'x' }, 'file_not_allowed'],
    ['packages', { 'node_modules/x/index.js': 'x' }, 'file_not_allowed'],
    ['a program', { 'assets/tool.sh': 'x' }, 'file_type_not_allowed'],
    ['a file without a type', { 'assets/tool': 'x' }, 'file_type_not_allowed'],
    ['no manifest', { 'manifest.json': '{}' }, 'manifest_invalid'],
    ['a broken design', { 'design/design.json': '[]' }, 'design_invalid'],
    ['credits that are none', { 'credits.json': '[]' }, 'credits_invalid'],
  ])('is refused with %s', async (_name, files, code) => {
    const { deps, upload } = await fixture();
    expect(await errorOf(await upload(build(files as Record<string, string>)))).toEqual([422, code]);
    expect(uploadRecords(deps)).toEqual([]);
    expect(readdirSync(join(deps.config.gamesRoot, '.staging'))).toEqual([]);
  });

  it('is taken from the editors of the game only, with a commit, and so many an hour', async () => {
    const { upload, other, give, send, uploaded, status } = await fixture();
    expect((await upload(undefined, { as: {} })).status).toBe(401);
    expect((await upload(undefined, { as: other.headers })).status).toBe(404);
    expect((await upload(undefined, { game: OTHERS_GAME })).status).toBe(404);
    give('play');
    expect((await upload(undefined, { as: other.headers })).status).toBe(403);
    expect(await errorOf(await upload(undefined, { commit: 'main' }))).toEqual([400, 'invalid_commit']);
    const { buildId } = await uploaded();
    expect((await send(`/games/${GAME}/uploads/${buildId}`, other.headers)).status).toBe(403);
    expect((await status(buildId)).buildId).toBe(buildId);
    const archive = Buffer.from('x');
    for (let count = 1; count < 20; count += 1) expect((await upload(archive)).status).toBe(422);
    expect(await errorOf(await upload(archive))).toEqual([429, 'too_many_uploads']);
  });
});

describe('what an upload may cost', () => {
  it('is refused when the app would search too many scripts for too many names', async () => {
    const dir = testTempDir('ogm-upload-scan-');
    const files = {
      'index.html': 10,
      'a/game.js': 50,
      'a/UI.CSS': 20,
      'a/icon.svg': 10,
      'a/m.mjs': 10,
      'a/b.png': 900,
    };
    mkdirSync(join(dir, 'a'));
    for (const [path, bytes] of Object.entries(files)) writeFileSync(join(dir, path), 'x'.repeat(bytes));
    /* 100 bytes of scripts beside 6 files; the picture's bytes don't count. */
    await checkUploadedFiles(dir, 600);
    await expect(checkUploadedFiles(dir, 599)).rejects.toThrow(/^scripts_too_large: .*beside 6 files/u);
    expect(SCAN_LIMIT).toBe(10e6 * 2_000);
  });

  it('answers that in plain words', async () => {
    const { upload, deps } = await fixture();
    const many = Object.fromEntries(Array.from({ length: 1_000 }, (_, index) => [`assets/${index}.txt`, 'x']));
    const response = await upload(build({ ...many, 'assets/big.js': 'x'.repeat(21e6) }));
    const message = expect.stringContaining('make the scripts smaller') as string;
    expect([response.status, await response.json()]).toEqual([422, { error: 'scripts_too_large', message }]);
    expect(uploadRecords(deps)).toEqual([]);
  });

  it('is refused while the disk has too little room', async () => {
    const { deps, upload } = await fixture();
    deps.config.uploadMinFreeGb = 1e9;
    const response = await upload();
    const message = expect.stringContaining('too little free disk space') as string;
    expect([response.status, await response.json()]).toEqual([507, { error: 'no_space_for_uploads', message }]);
    deps.config.uploadMinFreeGb = 0;
    expect((await upload()).status).toBe(201);
  });
});

describe('the check of an upload', () => {
  it('plays its files closed off, in the turn of the input checks, and signs what it found', async () => {
    const { deps, uploaded, status, files } = await fixture();
    const { buildId } = await uploaded();
    const play = vi.fn(plays);
    const turn = (busy?: string) =>
      inputCheckTurn(
        deps,
        async () => undefined,
        undefined,
        Date.now(),
        () => busy,
        () => checkNextUpload(deps, play),
      );
    await turn('busy');
    expect((await status(buildId)).state).toBe('checking');
    await turn();
    expect((await status(buildId)).state).toBe('ready');
    expect([play.mock.calls[0]![1], play.mock.calls[0]![3]]).toEqual([files(buildId), true]);
    expect(cleared(deps, buildId)).toBe(true);
    await turn();
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('that gives way to releases is not refused for it', async () => {
    const { deps, uploaded, status } = await fixture();
    const { buildId } = await uploaded();
    const gave: (boolean | undefined)[] = [];
    const slow: PlayInputs = async (_deps, _dist, _out, _alone, options) => {
      gave.push(options!.giveWay?.());
      return passes().map((one) => (one.id === 'mouse' ? { ...one, verdict: 'inconclusive' } : one));
    };
    const start = Date.now();
    for (let hour = 0; hour < 7; hour += 1) await checkNextUpload(deps, slow, start + hour * 3_600_000, () => true);
    expect(gave).toEqual([true, undefined, true, undefined, true, undefined, true]);
    expect((await status(buildId)).state).toBe('checking');
    await checkNextUpload(deps, slow, start + 7 * 3_600_000, () => true);
    expect((await status(buildId)).state).toBe('refused');
  });

  it('that fails names it and shows its picture to the editors, and deletes the files', async () => {
    const { deps, uploaded, status, publish, send, headers, other, files } = await fixture();
    const { buildId } = await uploaded();
    await checkNextUpload(deps, mouseFails);
    const refusal = { check: 'input check', detail: 'mouse: nothing moved', pictures: ['mouse-failed.png'] };
    expect(await status(buildId)).toEqual({ buildId, commit: COMMIT, state: 'refused', refusal });
    const picture = (name: string, as = headers as Record<string, string>) =>
      send(`/games/${GAME}/uploads/${buildId}/pictures/${name}`, as);
    const shown = await picture('mouse-failed.png');
    expect([shown.headers.get('content-type'), await shown.text()]).toEqual(['image/png', 'picture']);
    for (const name of ['mouse-title.png', '..%2F..%2Fx.png', 'input-check.json'])
      expect((await picture(name)).status).toBe(404);
    expect((await picture('mouse-failed.png', other.headers)).status).toBe(404);
    expect(await errorOf(await publish(buildId))).toEqual([409, 'upload_refused']);
    await dropOldUploads(deps);
    expect(existsSync(files(buildId))).toBe(false);
    expect((await status(buildId)).refusal).toEqual(refusal);
  });

  it('asks for the licences of a release first', async () => {
    const { deps, uploaded, status, checkRights } = await fixture();
    checkRights.mockResolvedValue([{ code: 'rights', detail: 'kit/tree: may not be shared' }]);
    const { buildId } = await uploaded();
    const play = vi.fn(plays);
    await checkNextUpload(deps, play);
    expect((await status(buildId)).refusal).toEqual({ check: 'licences', detail: 'kit/tree: may not be shared' });
    expect(play).not.toHaveBeenCalled();
  });

  it('is tried again when the host could not do it, and given up in the end', async () => {
    const { deps, uploaded, status } = await fixture();
    const { buildId } = await uploaded();
    const broken = vi.fn<PlayInputs>(async () => Promise.reject(new Error('no browser')));
    const at = Date.now();
    await checkNextUpload(deps, broken, at);
    expect(await checkNextUpload(deps, broken, at + 60_000)).toBeUndefined();
    for (const turn of [1, 2]) await checkNextUpload(deps, broken, at + turn * 20 * 60_000);
    expect((await status(buildId)).state).toBe('checking');
    await checkNextUpload(deps, broken, at + 60 * 60_000);
    expect(broken).toHaveBeenCalledTimes(4);
    expect((await status(buildId)).refusal!.check).toBe('input check');
  });

  it('is done with a closed network for uploads and not for our own builds', async () => {
    const { deps, uploaded, files } = await fixture();
    const alone = async (buildId: string) => {
      const play = vi.fn(plays);
      await runInputCheck(deps, { gameId: GAME, buildId }, play);
      return play.mock.calls[0]![3];
    };
    const { buildId } = await uploaded();
    expect(await alone(buildId)).toBe(true);
    execFileSync('cp', ['-r', files(buildId), files('b_own')]);
    expect(await alone('b_own')).toBe(false);
  });
});

describe('the release of an upload', () => {
  it('goes the way of every other build, with exactly the files that were played', async () => {
    const { deps, ready, publish, status, rowOf, operations, github, files } = await fixture();
    const buildId = await ready();
    const before = readdirSync(files(buildId));
    const response = await publish(buildId);
    expect([response.status, await response.json()]).toEqual([201, expect.objectContaining({ buildId })]);
    expect(operations).toEqual([expect.objectContaining({ kind: 'release', sha: COMMIT })]);
    expect(github.asked).toEqual([`http://commit.test/internal/games/${GAME}/commits/${COMMIT}`]);
    expect(rowOf(buildId).status).toBe('tested');
    expect(newestBuild(deps, GAME)).toBe(buildId);
    expect(await status(buildId)).toMatchObject({ state: 'released', version: expect.any(String) });
    expect(readdirSync(files(buildId))).toEqual(expect.arrayContaining(before));
    /* A released one is a build like any other, however old. */
    await dropOldUploads(deps, Date.now() + 2 * DAYS);
    expect(existsSync(files(buildId))).toBe(true);
  });

  it('waits for the release check where the host has one, and goes out when that passes', async () => {
    const { deps, ready, publish, status, operations } = await fixture();
    Object.assign(deps.config, { gameReleaseCheck: true, artifactReleaseGate: true });
    deps.db.update(schema.games).set({ visibility: 'listed' }).run();
    const buildId = await ready();
    for (let turn = 0; turn < 2; turn += 1) {
      expect((await publish(buildId)).status).toBe(202);
      expect((await status(buildId)).state).toBe('ready');
    }
    expect(operations).toEqual([]);
    const { headRev } = deps.db.select().from(schema.branches).where(eq(schema.branches.latestBuildId, buildId)).get()!;
    recordReleasePass(deps, buildId, headRev);
    expect((await publish(buildId)).status).toBe(201);
  });

  it('is refused before the check has passed, and for a commit that is not on main or too old', async () => {
    const { deps, uploaded, publish, github, operations } = await fixture();
    const { buildId } = await uploaded();
    const refusal = async () => errorOf(await publish(buildId));
    expect(await refusal()).toEqual([409, 'upload_not_checked']);
    await checkNextUpload(deps, plays);
    github.place = { onMain: false, after: false };
    expect(await refusal()).toEqual([409, 'commit_not_on_main']);
    github.place = { onMain: true, after: false };
    expect(await refusal()).toEqual([409, 'commit_older']);
    github.away = true;
    expect(await refusal()).toEqual([503, 'commit_unavailable']);
    expect([newestBuild(deps, GAME), operations]).toEqual([undefined, []]);
  });

  it('is refused when somebody writes that it passed, or its files changed since', async () => {
    const { deps, uploaded, ready, publish, files } = await fixture();
    const { buildId } = await uploaded();
    saveUpload(deps, { ...uploadRecord(deps, buildId)!, state: 'ready' });
    expect(await errorOf(await publish(buildId))).toEqual([409, 'input_check_required']);
    const played = await ready(build({ 'assets/more.js': 'more' }));
    writeFileSync(join(files(played), 'assets', 'cache-plan.json'), JSON.stringify({ entries: [] }));
    expect(await errorOf(await publish(played))).toEqual([409, 'input_check_required']);
    expect(newestBuild(deps, GAME)).toBeUndefined();
  });

  it('changes nothing when the game changed since the person looked', async () => {
    const { deps, ready, publish, rowOf, operations } = await fixture();
    const buildId = await ready();
    const main = () => deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, GAME)).get()!;
    const before = main();
    const refusal = async (shown: object) => errorOf(await publish(buildId, undefined, shown));
    expect(await refusal({ liveReleaseId: 'rel_other' })).toEqual([409, 'pointer_moved']);
    expect(await refusal({ rev: before.headRev + 1 })).toEqual([409, 'design_superseded']);
    expect([main(), rowOf(buildId).status, operations]).toEqual([before, 'building', []]);
    expect((await publish(buildId, undefined, { liveReleaseId: null, rev: before.headRev })).status).toBe(201);
  });

  it('needs the right to publish, and has no way round it', async () => {
    const { deps, ready, publish, other, give, send, user } = await fixture();
    const buildId = await ready();
    expect((await publish(buildId, other.headers)).status).toBe(404);
    give('play');
    expect((await publish(buildId, other.headers)).status).toBe(403);
    const lease = { buildId, sessionId: 's', token: 1 };
    const switched = await send(`/games/${GAME}/branches/main/switch`, user.headers, lease);
    expect(await errorOf(switched)).toEqual([409, 'build_not_tested']);
    expect(newestBuild(deps, GAME)).toBeUndefined();
    give('edit');
    expect((await publish(buildId, other.headers)).status).toBe(403);
    expect((await publish(buildId)).status).toBe(201);
  });

  it('asks whether its commit holds the build that it replaces', async () => {
    const { ready, publish, upload, deps, github } = await fixture();
    await publish(await ready());
    const next = (await (await upload(undefined, { commit: 'e'.repeat(40) })).json()) as BuildUpload;
    await checkNextUpload(deps, plays);
    expect((await publish(next.buildId)).status).toBe(201);
    expect(github.asked.at(-1)).toContain(`/commits/${'e'.repeat(40)}?after=${COMMIT}`);
  });
});

it('keeps an upload that a bug report needs, closed, until its files can go', async () => {
  const { deps, ready, upload, files, status, publish, rowOf } = await fixture();
  const buildId = await ready();
  deps.sqlite.pragma('foreign_keys = OFF');
  const report = {
    id: 'rep_1',
    gameId: GAME,
    buildHash: buildId,
    signature: 's',
    reporterId: 'u',
    route: 'stored' as const,
  };
  const at = { reproduction: 'wrong_behaviour' as const, createdAt: '2026-12-01T00:00:00.000Z' };
  deps.db
    .insert(schema.reports)
    .values({ ...report, ...at })
    .run();
  const next = await upload(undefined, { commit: 'e'.repeat(40) });
  expect(next.status).toBe(201);
  expect([existsSync(files(buildId)), rowOf(buildId).status]).toEqual([true, 'failed']);
  const kept = await status(buildId);
  expect([kept.state, kept.preview, kept.refusal!.check]).toEqual(['refused', undefined, 'waiting time']);
  expect(await errorOf(await publish(buildId))).toEqual([409, 'upload_refused']);
  await dropOldUploads(deps, Date.now() + DAYS + 60_000);
  expect(uploadRecord(deps, buildId)).toBeDefined();
  deps.sqlite.prepare('DELETE FROM reports').run();
  await dropOldUploads(deps, Date.now() + DAYS + 60_000);
  expect([existsSync(files(buildId)), uploadRecord(deps, buildId)]).toEqual([false, undefined]);
});

it('never deletes a build that was opened, also when main has a newer one', async () => {
  const { deps, ready, publish, files, rowOf } = await fixture();
  const buildId = await ready();
  expect((await publish(buildId)).status).toBe(201);
  const record = uploadRecord(deps, buildId) ?? {
    ...{ gameId: GAME, buildId, commit: 'c', sha256: 's', by: 'u' },
    ...{ at: '', state: 'ready' as const, tries: 0 },
  };
  deps.db.update(schema.branches).set({ latestBuildId: null }).run();
  await dropUpload(deps, record);
  expect([existsSync(files(buildId)), rowOf(buildId).status, rowOf(buildId).artifact]).toEqual([
    true,
    'tested',
    'present',
  ]);
  expect(uploadRecord(deps, buildId)?.state).not.toBe('refused');
});

it('deletes an upload that nobody released after its days, with its preview', async () => {
  const { deps, ready, send, headers, files, rowOf, publish } = await fixture();
  const buildId = await ready();
  await dropOldUploads(deps, Date.now() + DAYS - 60_000);
  expect(existsSync(files(buildId))).toBe(true);
  await dropOldUploads(deps, Date.now() + DAYS + 60_000);
  expect([existsSync(files(buildId)), rowOf(buildId).artifact]).toEqual([false, 'gc']);
  expect((await send(`/games/${GAME}/uploads/${buildId}`, headers)).status).toBe(404);
  expect((await publish(buildId)).status).toBe(409);
});
