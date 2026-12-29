import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ChangeStatus, ChangeWork } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { INPUT_CASE_IDS, type InputResult } from '@ogm/gm-verify';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { authorizedPreview } from '../src/artifacts/authorized-preview.js';
import { BUILD_MS, BUILD_TRIES, nextWork } from '../src/game-source/change-builds.js';
import { checkNextPreview } from '../src/game-source/check-preview.js';
import { dropOldPreviews, PREVIEW_DAYS } from '../src/game-source/old-previews.js';
import { inputCheckTurn, runInputCheck, type PlayInputs } from '../src/input-checks/run.js';
import { facts } from '../src/operator/game-facts.js';
import { agentFixture, errorOf, GAME, OTHER, OTHERS_GAME } from './agents.fixture.js';
import { builtFiles } from './builds/fixtures.js';
import { INTERNAL_TOKEN } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const COMMIT = 'c'.repeat(40);
const MERGED = 'e'.repeat(40);
const change = {
  ...{ base: 'b'.repeat(40), title: 'Open the gate', description: 'The gate now opens.' },
  files: [{ path: 'src/main.js', content: 'dHdvCg==' }],
};
const passes = (): InputResult[] => INPUT_CASE_IDS.map((id) => ({ id, verdict: 'pass', reason: 'ok' }));
const mouseFails: PlayInputs = async (_deps, _dist, out) => {
  writeFileSync(join(out, 'mouse-title.png'), 'title');
  writeFileSync(join(out, 'mouse-failed.png'), 'picture');
  return passes().map((one) => (one.id === 'mouse' ? { ...one, verdict: 'fail', reason: 'nothing moved' } : one));
};
const archive = () => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', builtFiles(), '.']);

/** The app beside a commit service with one change, which `github` describes. */
async function fixture() {
  const agents = await agentFixture();
  const { deps, send, app } = agents;
  Object.assign(deps.config, { commitInternalUrl: 'http://commit.test', commitServiceToken: 'x'.repeat(32) });
  deps.registry.reviewHold = async () => false;
  deps.db.update(schema.games).set({ githubOwner: 'studio', githubRepo: 'games', githubPath: 'games/x' }).run();
  const github: Record<string, unknown> = {
    ...{ change: 12, state: 'open', title: change.title, commit: COMMIT },
    checks: [{ name: 'required', state: 'passed' }],
  };
  const operations: { kind: string }[] = [];
  const commit = { refuses: false };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: string | URL, init: RequestInit = {}) => {
      if (init.method !== 'POST') return Response.json(github);
      const operation = JSON.parse(init.body as string) as { kind: string };
      operations.push(operation);
      if (commit.refuses)
        return Response.json({ ok: false, verdict: { allowed: false, reasons: [{ code: 'path', detail: 'no' }] } });
      if (operation.kind !== 'merge') return Response.json({ ok: true, sha: github.commit, change: 12, ticket: 11 });
      Object.assign(github, { state: 'merged', merged: MERGED });
      return Response.json({ ok: true, sha: MERGED });
    }),
  );
  const { headers } = await agents.agent();
  const internal = { 'x-ogm-internal': INTERNAL_TOKEN };
  const host = (path: string, body?: unknown, as: Record<string, string> = internal) =>
    app.request(`/internal/operator/changes/${path}`, {
      ...{ method: 'POST', headers: { ...as, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) },
    });
  const next = async () => {
    const response = await host('next');
    return response.status === 204 ? undefined : ((await response.json()) as ChangeWork);
  };
  const upload = (sha = COMMIT) =>
    app.request(`/internal/operator/changes/${GAME}/12/preview`, {
      ...{ method: 'POST', headers: { ...internal, 'x-gm-sha': sha }, body: new Uint8Array(archive()) },
    });
  const handIn = () => send(`/games/${GAME}/changes`, headers, change);
  const status = async () => (await (await send(`/games/${GAME}/changes/12`, headers)).json()) as ChangeStatus;
  const publish = (as = headers, commitId = COMMIT) =>
    send(`/games/${GAME}/changes/12/publish`, as, { commit: commitId });
  /** Handed in, built and played. */
  const ready = async () => {
    await handIn();
    await next();
    const made = await upload();
    expect([made.status, await made.text()]).toEqual([201, expect.any(String)]);
    await checkNextPreview(deps, async () => passes());
  };
  return { ...agents, github, operations, commit, headers, host, next, upload, handIn, status, publish, ready };
}

describe('the preview of a change from outside', () => {
  it('is built by the host at the exact commit, played, and then linked for whoever may edit the game', async () => {
    const { deps, handIn, next, upload, status } = await fixture();
    await handIn();
    expect((await status()).build).toEqual({ commit: COMMIT, state: 'waiting' });
    expect(await next()).toEqual({ gameId: GAME, slug: GAME, change: 12, kind: 'preview', commit: COMMIT });
    expect(await next()).toBeUndefined();
    expect((await upload()).status).toBe(201);
    expect((await status()).build).toEqual({ commit: COMMIT, state: 'checking' });
    const play = vi.fn<PlayInputs>(async () => passes());
    await checkNextPreview(deps, play);
    expect(play.mock.calls[0]![3]).toBe(true);
    const { build } = await status();
    expect(build).toMatchObject({ state: 'ready' });
    expect(build!.preview).toMatch(/^\/g\/agent-game\/review-play-test\?build=preview-[0-9a-f-]{36}&preview=11$/u);
  });

  it('is played in the turn of the input checks when no release waits', async () => {
    const { deps, handIn, next, upload, status } = await fixture();
    await handIn();
    await next();
    await upload();
    const settle = async () => undefined;
    const idle = () => checkNextPreview(deps, async () => passes());
    await inputCheckTurn(deps, settle, undefined, Date.now(), () => 'busy', idle);
    expect((await status()).build!.state).toBe('checking');
    await inputCheckTurn(deps, settle, undefined, Date.now(), () => undefined, idle);
    expect((await status()).build!.state).toBe('ready');
  });

  it('that fails names the check and shows its picture to editors alone', async () => {
    const { deps, handIn, next, upload, status, send, headers, other } = await fixture();
    await handIn();
    await next();
    await upload();
    await checkNextPreview(deps, mouseFails);
    expect((await status()).build).toEqual({
      ...{ commit: COMMIT, state: 'failed' },
      refusal: { check: 'input check', detail: 'mouse: nothing moved', pictures: ['mouse-failed.png'] },
    });
    const picture = await send(`/games/${GAME}/changes/12/pictures/mouse-failed.png`, headers);
    expect([picture.status, picture.headers.get('content-type'), await picture.text()]).toEqual([
      ...[200, 'image/png', 'picture'],
    ]);
    for (const name of ['mouse-title.png', '..%2F..%2Fx.png', 'input-check.json'])
      expect((await send(`/games/${GAME}/changes/12/pictures/${name}`, headers)).status).toBe(404);
    expect((await send(`/games/${GAME}/changes/12/pictures/mouse-failed.png`, other.headers)).status).toBe(404);
  });

  it('is not open to people who only play the game', async () => {
    const { deps, ready, status, send, other, headers } = await fixture();
    deps.db.update(schema.games).set({ visibility: 'listed', releaseState: 'released' }).run();
    await ready();
    const buildId = new URLSearchParams((await status()).build!.preview!.split('?')[1]).get('build')!;
    const listed = async (as: Record<string, string>) =>
      ((await (await send(`/games/${GAME}/previews`, as)).json()) as { previews: unknown[] }).previews.length;
    expect([await listed(headers), await listed(other.headers)]).toEqual([1, 0]);
    const player = { kind: 'user', userId: other.id, displayName: 'Sam', platformRole: 'none' } as const;
    const may = (principal: Parameters<typeof authorizedPreview>[1]) =>
      authorizedPreview(deps, principal, GAME, '11', buildId);
    expect(await may({ ...player, capability: 'creator' })).toBe(false);
    const owner = deps.db.select().from(schema.games).where(eq(schema.games.id, GAME)).get()!.ownerId;
    expect(await may({ ...player, userId: owner, capability: 'creator' })).toBe(true);
  });

  it('is refused with the name that the host gives, and only for the build under way', async () => {
    const { handIn, next, host, status, upload } = await fixture();
    await handIn();
    const failed = { kind: 'preview', commit: COMMIT, check: 'pnpm run test' };
    expect((await host(`${GAME}/12/failed`, failed)).status).toBe(409);
    await next();
    expect((await upload('d'.repeat(40))).status).toBe(409);
    expect((await host(`${GAME}/12/failed`, failed)).status).toBe(204);
    expect((await status()).build).toEqual({
      ...{ commit: COMMIT, state: 'failed', refusal: { check: 'pnpm run test' } },
    });
  });

  it('is given up when the host never ends it', async () => {
    const { deps, handIn, status } = await fixture();
    await handIn();
    for (let turn = 0; turn < BUILD_TRIES; turn += 1)
      expect(nextWork(deps, Date.now() + turn * (BUILD_MS + 1))).toBeDefined();
    expect(nextWork(deps, Date.now() + BUILD_TRIES * (BUILD_MS + 1))).toBeUndefined();
    expect((await status()).build).toMatchObject({ state: 'failed', refusal: { check: 'studio build' } });
  });

  it('is asked for by nobody without the internal token', async () => {
    const { host, headers, user } = await fixture();
    for (const as of [{}, headers, user.headers])
      for (const path of ['next', `${GAME}/12/failed`, `${GAME}/12/preview`])
        expect([401, 403]).toContain((await host(path, {}, as)).status);
  });
});

describe('old previews of changes from outside', () => {
  const DAY = 24 * 60 * 60_000;
  const onDisk = (root: string) => {
    const folder = join(root, '.previews', GAME, '.builds');
    return existsSync(folder) ? readdirSync(folder) : [];
  };

  it('are deleted when the change is replaced, and the new one stays until its days are over', async () => {
    const { deps, ready, github, handIn, next, upload, status, publish } = await fixture();
    await ready();
    const [first] = onDisk(deps.config.gamesRoot);
    await dropOldPreviews(deps);
    expect(onDisk(deps.config.gamesRoot)).toEqual([first]);
    github.commit = 'd'.repeat(40);
    await handIn();
    await next();
    expect((await upload('d'.repeat(40))).status).toBe(201);
    await checkNextPreview(deps, async () => passes());
    await dropOldPreviews(deps);
    const [second, ...more] = onDisk(deps.config.gamesRoot);
    expect(more).toEqual([]);
    expect(second).not.toBe(first);
    expect((await status()).build!.state).toBe('ready');
    await dropOldPreviews(deps, Date.now() + PREVIEW_DAYS * DAY + DAY);
    expect(onDisk(deps.config.gamesRoot)).toEqual([]);
    expect((await status()).build).toMatchObject({ state: 'failed', refusal: { check: 'preview' } });
    expect((await publish(undefined, 'd'.repeat(40))).status).toBe(409);
  });

  it('are deleted when the change is refused, and the pictures of the refusal later', async () => {
    const { deps, handIn, next, upload, status } = await fixture();
    await handIn();
    await next();
    await upload();
    await checkNextPreview(deps, mouseFails);
    await dropOldPreviews(deps);
    expect(onDisk(deps.config.gamesRoot)).toEqual([]);
    expect((await status()).build!.refusal!.pictures).toEqual(['mouse-failed.png']);
    await dropOldPreviews(deps, Date.now() + PREVIEW_DAYS * DAY + DAY);
    expect((await status()).build!.refusal!.pictures).toEqual([]);
  });

  it('are deleted when the change is published', async () => {
    const { deps, ready, publish, status } = await fixture();
    await ready();
    await publish();
    await dropOldPreviews(deps);
    expect(onDisk(deps.config.gamesRoot)).toHaveLength(1);
    const at = '2026-12-02T00:00:00.000Z';
    deps.sqlite.pragma('foreign_keys = OFF');
    deps.db
      .insert(schema.builds)
      .values({
        ...({ id: 'b_main1', gameId: GAME, branchId: 'main', gitSha: MERGED, status: 'tested' } as const),
        ...({ artifact: 'present', sdkVersion: '1.0.0', saveSchemaVersion: 1, achievementCatalogHash: 'a' } as const),
        ...{ artifactPath: 'x', createdAt: at },
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        ...({ id: 'r_1', gameId: GAME, seq: 1, version: '1.0.0', buildId: 'b_main1', kind: 'publish' } as const),
        ...{ snapshotId: 's', gitTag: 'v1', changelogJson: '[]', publishedBy: 'x', publishedAt: at },
      })
      .run();
    await dropOldPreviews(deps);
    expect(onDisk(deps.config.gamesRoot)).toEqual([]);
    const { build, publish: published } = await status();
    expect([build, published?.state]).toEqual([{ commit: COMMIT, state: 'ready' }, 'published']);
  });

  it('are not touched while the host still builds, nor those of our own work', async () => {
    const { deps, handIn, next } = await fixture();
    await handIn();
    await next();
    const { createPreview } = await import('../src/previews/store.js');
    const mine = await createPreview(deps, GAME, '77', 'f'.repeat(40), archive());
    const fresh = await createPreview(deps, GAME, '11', COMMIT, archive());
    await dropOldPreviews(deps, Date.now() + DAY);
    expect(onDisk(deps.config.gamesRoot).sort()).toEqual([mine.buildId, fresh.buildId].sort());
  });
});

describe('publishing a change from outside', () => {
  it('merges the commit that was checked and asks the host for the build of main', async () => {
    const { ready, publish, operations, next, status } = await fixture();
    await ready();
    expect((await publish()).status).toBe(202);
    expect(operations.at(-1)).toEqual({ kind: 'merge', gameId: GAME, prNumber: 12, sha: COMMIT });
    expect((await status()).publish).toEqual({ commit: MERGED, state: 'waiting' });
    expect(await next()).toMatchObject({ kind: 'publish', commit: MERGED });
    expect((await publish()).status).toBe(202);
    expect(operations.filter(({ kind }) => kind === 'merge')).toHaveLength(1);
    expect(await next()).toBeUndefined();
  });

  it('is refused for a change that is not ready, whatever is wrong with it', async () => {
    const { deps, handIn, next, upload, publish, github, operations, ready, headers } = await fixture();
    const refusal = async (commit = COMMIT) => (await errorOf(await publish(headers, commit)))[1];
    await handIn();
    expect(await refusal()).toBe('preview_not_ready');
    await next();
    await upload();
    expect(await refusal()).toBe('preview_not_ready');
    await checkNextPreview(deps, mouseFails);
    expect(await refusal()).toBe('preview_not_ready');
    await ready();
    expect(await refusal('d'.repeat(40))).toBe('change_replaced');
    github.moved = { head: 'd'.repeat(40), changed: ['src/main.js'] };
    expect(await refusal()).toBe('main_moved');
    delete github.moved;
    for (const state of ['waiting', 'failed']) {
      github.checks = [{ name: 'required', state }];
      expect(await refusal()).toBe('change_checks');
    }
    github.checks = [];
    github.state = 'closed';
    expect(await refusal()).toBe('change_closed');
    expect(operations.filter(({ kind }) => kind === 'merge')).toEqual([]);
  });

  it('is refused to everyone without the right to publish the game', async () => {
    const { deps, ready, publish, other, operations } = await fixture();
    await ready();
    expect((await publish(other.headers)).status).toBe(404);
    const access = (value: 'play' | 'edit') =>
      deps.db
        .insert(schema.gameAccess)
        .values({
          ...{ gameId: GAME, email: OTHER, access: value },
          ...{ updatedBy: other.id, updatedAt: '2026-12-01T00:00:00.000Z' },
        })
        .onConflictDoUpdate({ target: [schema.gameAccess.gameId, schema.gameAccess.email], set: { access: value } })
        .run();
    access('play');
    expect((await publish(other.headers)).status).toBe(403);
    expect(operations.filter(({ kind }) => kind === 'merge')).toEqual([]);
    access('edit');
    expect((await publish(other.headers)).status).toBe(202);
  });

  it('reports the build of main, which has to pass the input check itself', async () => {
    const { deps, ready, publish, next, status } = await fixture();
    delete deps.inputChecks;
    deps.config.inputCheckKeyFile = join(testTempDir('ogm-input-key-'), 'key.pem');
    await ready();
    await publish();
    await next();
    const at = '2026-12-02T00:00:00.000Z';
    const { id: branchId } = deps.db
      .insert(schema.branches)
      .values({
        id: 'br_main',
        gameId: GAME,
        name: 'main',
        gitRef: 'main',
        status: 'active',
        createdBy: 'x',
        createdAt: at,
      })
      .returning()
      .get();
    deps.db
      .insert(schema.builds)
      .values({
        ...({ id: 'b_main1', gameId: GAME, branchId, gitSha: MERGED, status: 'tested', artifact: 'present' } as const),
        ...{ sdkVersion: '1.0.0', saveSchemaVersion: 1, achievementCatalogHash: 'a', artifactPath: 'x', createdAt: at },
      })
      .run();
    expect((await status()).publish).toEqual({ commit: MERGED, state: 'checking', buildId: 'b_main1' });
  });
});

describe('a game with code from outside', () => {
  it('is marked for the host from its first change on, and no other game is', async () => {
    const { deps, handIn, commit } = await fixture();
    const game = (id: string) => deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()!;
    expect(facts(deps, game(GAME)).outsideCode).toBe(false);
    commit.refuses = true;
    expect((await handIn()).status).toBe(422);
    expect(facts(deps, game(GAME)).outsideCode).toBe(true);
    expect(facts(deps, game(OTHERS_GAME)).outsideCode).toBe(false);
  });

  it('stays marked when one change is refused while another is accepted', async () => {
    const { deps, handIn, commit, publish } = await fixture();
    const outsideCode = () =>
      facts(deps, deps.db.select().from(schema.games).where(eq(schema.games.id, GAME)).get()!).outsideCode;
    /* The first one is still with the commit service, which will refuse it, when the second is accepted. */
    const answer = globalThis.fetch;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
      if (init.method !== 'POST' || !first) return answer(input, init);
      first = false;
      await held;
      commit.refuses = true;
      return answer(input, init);
    });
    const refused = handIn();
    await vi.waitFor(() => expect(first).toBe(false));
    expect((await handIn()).status).toBeLessThan(300);
    release();
    expect((await refused).status).toBe(422);
    expect(outsideCode()).toBe(true);
    /* Should the mark ever be missing, publishing the change sets it again. */
    deps.sqlite.prepare("DELETE FROM app_meta WHERE key LIKE 'outside-code:%'").run();
    await publish();
    expect(outsideCode()).toBe(true);
  });

  it('has every build of it played without a network', async () => {
    const { deps, handIn } = await fixture();
    const alone = async () => {
      const play = vi.fn<PlayInputs>(async () => []);
      await runInputCheck(deps, { gameId: GAME, buildId: 'b_1' }, play).catch(() => undefined);
      return play.mock.calls[0]?.[3];
    };
    const files = join(deps.config.gamesRoot, GAME, 'b_1', 'assets');
    execFileSync('mkdir', ['-p', files]);
    writeFileSync(join(files, 'cache-plan.json'), JSON.stringify({ entries: [] }));
    expect(await alone()).toBe(false);
    await handIn();
    expect(await alone()).toBe(true);
  });
});
