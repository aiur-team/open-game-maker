import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';

import {
  AssetsLockSchema,
  creditsFromLock,
  UI_LIBRARY_LOCK_FILE,
  UI_LIBRARY_PREVIEW_LOCK_FILE,
  uiLibraryLockEvidence,
} from '@ogm/contracts';
import { schema } from '@ogm/db';
import { createApp as createGamesHost } from '../../../games-host/src/server.js';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import previewRoutes from '../../src/previews/routes.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { answerPreview, createPreview, listPreviewHistory, previewDirectory } from '../../src/previews/store.js';
import { getRound, postRound, submitRound } from '../../src/review-rounds/store.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import type { AiurClient } from '@ogm/aiur-client';
import { scanPreviewRelay } from '../../src/previews/relay.js';
import { previewTicketVerifier } from '../../src/previews/ticket.js';
import { daemonRowForGame } from '../../src/jobs/daemons.js';
import { createApp } from '../../src/app/app.js';
import { buildRoutes } from '../../src/builds/routes.js';
import { mintPreviewToken } from '../../src/builds/preview-token.js';
import { hookPreviewToken } from '../../src/internal/bundle.js';
import { asUser, seedAccounts } from '../helpers.js';
import { bindPreview, validPreview } from '../../src/artifacts/grants.js';
import { builtFiles, ids, REPO, SECRET, SHA, world } from '../builds/fixtures.js';

const archive = () => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', builtFiles(), '.']);

function setup(authorizedLive = false) {
  const { deps } = world();
  deps.config.instanceOwnerId = ids.user;
  deps.registry.reviewHold = async () => false;
  deps.registry.reviewLabels = async () => ['agent:in-progress'];
  deps.registry.principalResolvers.push(async (c) => {
    if (c.req.header('cookie') === 'session=test') {
      c.set('agentAuthenticated', true);
      return {
        kind: 'user',
        userId: ids.user,
        displayName: 'Owner',
        platformRole: 'none',
        capability: 'creator',
      };
    }
    return null;
  });
  const app = createApp(deps);
  const publishLog = vi.fn(async () => {});
  app.route(
    '/internal',
    buildRoutes({
      daemonForSecret: async (secret) => (secret === SECRET ? REPO : null),
      gameForSecret: async (secret) => (secret === SECRET ? { repo: REPO, slug: 'castle-game' } : null),
      trackFor: async (_checkout, _path, _sha, id) => ({
        id,
        category: id === 'sound' ? 'sound' : id === 'game' || id === 'mock-game' ? 'gameplay' : 'art',
        phases: [
          { id: id === 'mock-game' ? 'mock' : id === 'sound' ? 'cue' : 'concept', ticket: '12', template: 'next' },
        ],
      }),
      publishLog,
      authorizedLive,
      ...(authorizedLive
        ? {
            submitReview: async (context, gameId, value, effort, audioVerified) =>
              submitRound(context.db, gameId, value, effort, audioVerified),
          }
        : {}),
    }),
  );
  const [owner, repo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner: owner, githubRepo: repo }).where(eq(schema.games.id, ids.game)).run();
  const message = vi.fn(async () => ({}));
  deps.aiurClientForGame = vi.fn(async () => ({ message }) as never);
  app.route('/api/v1', previewRoutes);
  app.route('/api/v1', roundRoutes);
  const upload = (ticket = '12', auth = SECRET, body = archive(), branch = 'main') =>
    app.request(`http://example.test/internal/games/castle-game/previews/${ticket}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${auth}`, 'x-gm-sha': SHA, 'x-gm-branch': branch },
      body,
    });
  const list = () =>
    app.request(`http://example.test/api/v1/games/${ids.game}/previews`, {
      headers: { ...asUser(ids.user), cookie: 'session=test' },
    });
  const editorList = () =>
    app.request(`http://example.test/api/v1/games/${ids.game}/editor/previews`, {
      headers: { ...asUser(ids.user), cookie: 'session=test' },
    });
  const answer = (buildId: string, note = 'Great') =>
    app.request(`http://example.test/api/v1/games/${ids.game}/previews/12/answer`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ buildId, verdict: 'looks right', note }),
    });
  return { deps, app, upload, list, editorList, answer, message, publishLog };
}

function enableTracks(deps: ReturnType<typeof setup>['deps']) {
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'castle-game',
      repo: REPO,
      checkoutPath: '/fixture',
      unit: 'fixture',
      envFile: '/fixture',
      port: 12345,
      status: 'running',
      createdAt: '2026-11-13T00:00:00Z',
    })
    .run();
}

describe('review round previews', () => {
  it('rejects preview gallery media without matching locked rights and credits', async () => {
    const { deps } = setup();
    const files = builtFiles();
    const manifest = JSON.parse(readFileSync(join(files, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(files, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/index.html' }));
    mkdirSync(join(files, 'ui-library'));
    writeFileSync(join(files, 'ui-library/index.html'), '<img src="image.png">');
    writeFileSync(join(files, 'ui-library/image.png'), Buffer.from([1, 2, 3]));
    const bytes = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
    await expect(createPreview(deps, ids.game, '12', SHA, bytes)).rejects.toThrow('manifest_invalid');
  });

  it('rejects a preview whose declared gallery is absent', async () => {
    const { deps } = setup();
    const files = builtFiles();
    const manifest = JSON.parse(readFileSync(join(files, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(files, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/missing.html' }));
    const bytes = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
    await expect(createPreview(deps, ids.game, '12', SHA, bytes)).rejects.toThrow('manifest_invalid');
  });

  it('preserves an authored file at the gallery verification path in a preview without a gallery', async () => {
    const { deps } = setup();
    const files = builtFiles();
    writeFileSync(join(files, UI_LIBRARY_PREVIEW_LOCK_FILE), '{"runtime":true}');
    const bytes = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
    const preview = await createPreview(deps, ids.game, '12', SHA, bytes);
    const directory = previewDirectory(deps, ids.game, preview.buildId);
    expect(readFileSync(join(directory, UI_LIBRARY_PREVIEW_LOCK_FILE), 'utf8')).toBe('{"runtime":true}');
  });

  it('keeps a declared gallery available without preloading it in the preview game', async () => {
    const { deps } = setup();
    const files = builtFiles();
    const manifest = JSON.parse(readFileSync(join(files, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(files, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/index.html' }));
    mkdirSync(join(files, 'ui-library'));
    writeFileSync(join(files, 'ui-library/index.html'), '<img src="chip.png">');
    const image = Buffer.from([1, 2, 3]);
    const hash = (source: Uint8Array) => createHash('sha256').update(source).digest('hex');
    const lock = AssetsLockSchema.parse({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:fixtures/chip',
          path: 'design/ui/chip.png',
          sha256: hash(image),
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            source: { label: 'Fixture' },
            licenseSource: 'LICENSE',
            attribution: 'Creator',
          },
          added: '2026-11-01',
        },
      ],
    });
    const proof = uiLibraryLockEvidence([{ fileName: 'ui-library/chip.png', source: image }], lock, hash);
    writeFileSync(join(files, 'ui-library/chip.png'), image);
    writeFileSync(join(files, UI_LIBRARY_LOCK_FILE), JSON.stringify(proof));
    writeFileSync(join(files, 'credits.json'), JSON.stringify(creditsFromLock(lock)));
    writeFileSync(join(files, UI_LIBRARY_PREVIEW_LOCK_FILE), JSON.stringify(lock));
    writeFileSync(join(files, 'assets.lock.json'), '{"runtime":true}');
    const bytes = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
    const preview = await createPreview(deps, ids.game, '12', SHA, bytes);
    const directory = previewDirectory(deps, ids.game, preview.buildId);
    expect(readFileSync(join(directory, 'ui-library/index.html'), 'utf8')).toBe('<img src="chip.png">');
    expect(readFileSync(join(directory, 'ui-library/chip.png'))).toEqual(image);
    expect(readFileSync(join(directory, 'assets.lock.json'), 'utf8')).toBe('{"runtime":true}');
    expect(existsSync(join(directory, UI_LIBRARY_PREVIEW_LOCK_FILE))).toBe(false);
    const plan = JSON.parse(readFileSync(join(directory, 'assets/cache-plan.json'), 'utf8')) as {
      entries: { sourcePath?: string }[];
    };
    expect(plan.entries.some((entry) => entry.sourcePath?.startsWith('ui-library/'))).toBe(false);
  });

  it('keeps an existing preview reachable while refusing a new preview for a held ticket', async () => {
    const { deps, upload, list } = setup();
    expect((await upload()).status).toBe(201);
    const before = await (await list()).json();
    deps.registry.reviewHold = async () => true;
    expect((await upload()).status).toBe(409);
    expect(await (await list()).json()).toEqual(before);
    let checks = 0;
    deps.registry.reviewHold = async () => ++checks > 1;
    expect((await upload()).status).toBe(409);
    expect(await (await list()).json()).toEqual(before);
    expect(await listPreviewHistory(deps, ids.game)).toEqual([]);
    deps.registry.reviewHold = async () => {
      throw new Error('offline');
    };
    expect((await upload()).status).toBe(503);
    expect(await (await list()).json()).toEqual(before);
  });

  it('records creator notes and reports delivery after the reconciler sends them to the worker', async () => {
    const { deps, app } = setup();
    postRound(deps.db, {
      id: 'reconcile-round',
      gameId: ids.game,
      track: 'art',
      phase: 'concept',
      category: 'art',
      round: 1,
      ticket: '12',
      sha: SHA,
      media: '[]',
      postedAt: '2026-11-14T00:00:00Z',
    });
    const base = `http://example.test/api/v1/games/${ids.game}/review-rounds/reconcile-round`;
    const status = async () =>
      (await (await app.request(`${base}/status`, { headers: asUser(ids.user) })).json()) as { status: string };
    expect((await status()).status).toBe('open');
    expect(
      (
        await app.request(`${base}/answer`, {
          method: 'POST',
          headers: { ...asUser(ids.user), 'content-type': 'application/json' },
          body: JSON.stringify({ verdict: 'needs_work', note: 'More contrast' }),
        })
      ).status,
    ).toBe(200);
    expect(getRound(deps.db, ids.game, 'reconcile-round')?.notes).toBe('More contrast');
    expect((await status()).status).toBe('pending');
    let message: string | null = null;
    const rework = vi.fn(async (_ticket: string, reason: string) => {
      message = reason;
    });
    const client = {
      rework,
      ticketTranscript: async () => ({ events: message ? [{ body: message, turn_id: null }] : [], nextCursor: null }),
      issue: async () =>
        message
          ? {
              status: 'running',
              running: { session_id: 'run-1', started_at: '2026-11-14T01:00:01Z' },
              queue: { depth: 0 },
            }
          : { status: 'idle', running: null, queue: { depth: 0 } },
    } as unknown as AiurClient;
    const sync = createReviewSync({
      db: deps.db,
      clientForGame: async () => client,
      log: () => {},
      issues: {
        held: vi.fn().mockResolvedValue(false),
        legacyStarted: vi.fn(),
        integrated: vi.fn(),
        setFidelity: vi.fn(),
        close: vi.fn(),
        cancel: vi.fn(),
      },
      now: () => Date.parse('2026-11-14T01:01:00Z'),
    });
    await sync();
    expect(rework).toHaveBeenCalledOnce();
    expect(message).toContain('More contrast');
    expect((await status()).status).toBe('sent');
    deps.db
      .insert(schema.reviewPhaseOwners)
      .values({
        gameId: ids.game,
        track: 'art',
        phase: 'build',
        ticket: '12',
        sourceRoundId: 'reconcile-round',
      })
      .run();
    postRound(deps.db, {
      id: 'next-round',
      gameId: ids.game,
      track: 'art',
      phase: 'build',
      category: 'art',
      round: 1,
      ticket: '12',
      sha: SHA,
      media: '[]',
      postedAt: '2026-11-15T00:00:00Z',
    });
    expect(await status()).toMatchObject({
      status: 'sent',
      nextPhase: { phase: 'build', ticket: '12' },
      newRound: true,
    });
  });
  it('accepts feedback on a preview whose review round has been superseded', async () => {
    const { deps, upload, list, answer, message } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    const row = { gameId: ids.game, round: 1, ticket: '12', sha: SHA, postedAt: '2026-11-14T00:00:00Z' };
    postRound(deps.db, {
      ...row,
      id: 'old-preview',
      track: 'game',
      phase: 'build',
      category: 'gameplay',
      media: JSON.stringify([{ kind: 'build', ref: preview.buildId }]),
    });
    postRound(deps.db, {
      ...row,
      id: 'new-art',
      track: 'art',
      phase: 'build',
      category: 'art',
      media: '[]',
      postedAt: '2026-11-15T00:00:00Z',
    });
    expect(((await (await list()).json()) as { previews: { buildId: string }[] }).previews).toEqual([
      expect.objectContaining({ buildId: preview.buildId }),
    ]);
    expect((await answer(preview.buildId)).status).toBe(200);
    expect(await answerPreview(deps, ids.game, '12', preview.buildId, 'old review', 'looks right', undefined)).toBe(
      false,
    );
    expect(getRound(deps.db, ids.game, 'old-preview')?.verdict).toBeNull();
    expect(message).not.toHaveBeenCalled();
    expect((await upload()).status).toBe(201);
  });
  it('hides and rejects a standalone preview when a newer round exists', async () => {
    const { deps, upload, list, answer, message } = setup();
    await upload();
    const preview = ((await (await list()).json()) as { previews: { buildId: string; createdAt: string }[] })
      .previews[0]!;
    postRound(deps.db, {
      gameId: ids.game,
      round: 1,
      ticket: '12',
      sha: SHA,
      postedAt: new Date(Date.parse(preview.createdAt) + 1000).toISOString(),
      id: 'new-art',
      track: 'art',
      phase: 'build',
      category: 'art',
      media: '[]',
    });
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toEqual([]);
    expect((await answer(preview.buildId)).status).toBe(409);
    expect(await answerPreview(deps, ids.game, '12', preview.buildId, 'old review', 'looks right', undefined)).toBe(
      false,
    );
    expect(message).not.toHaveBeenCalled();
  });
  it('dismisses and restores a standalone preview during its undo window', async () => {
    const { app, upload, list } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    const path = `http://example.test/api/v1/games/${ids.game}/previews/12/${encodeURIComponent(preview.buildId)}/dismiss`;
    const headers = { ...asUser(ids.user), cookie: 'session=test' };
    expect((await app.request(path, { method: 'POST', headers })).status).toBe(200);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toEqual([]);
    expect((await app.request(path, { method: 'DELETE', headers })).status).toBe(200);
    expect(((await (await list()).json()) as { previews: { buildId: string }[] }).previews).toEqual([
      expect.objectContaining({ buildId: preview.buildId }),
    ]);
  });
  it('keeps an archived older round playable and accepts feedback without advancing the new one', async () => {
    const { deps, app, upload, list, answer } = setup();
    const first = (await (await upload()).json()) as { buildId: string };
    postRound(deps.db, {
      id: 'old-playable',
      gameId: ids.game,
      track: 'game',
      phase: 'build',
      category: 'gameplay',
      round: 1,
      ticket: '12',
      sha: SHA,
      postedAt: '2026-11-14T00:00:00Z',
      media: JSON.stringify([{ kind: 'build', ref: first.buildId }]),
    });
    postRound(deps.db, {
      id: 'new-art-before-upload',
      gameId: ids.game,
      track: 'art',
      phase: 'build',
      category: 'art',
      round: 1,
      ticket: '12',
      sha: SHA,
      postedAt: '2026-11-15T00:00:00Z',
      media: '[]',
    });
    const second = (await (await upload()).json()) as { buildId: string };
    postRound(deps.db, {
      id: 'new-playable',
      gameId: ids.game,
      track: 'game',
      phase: 'build',
      category: 'gameplay',
      round: 2,
      ticket: '12',
      sha: SHA,
      postedAt: '2026-11-16T00:00:00Z',
      media: JSON.stringify([{ kind: 'build', ref: second.buildId }]),
    });
    const previews = ((await (await list()).json()) as { previews: { buildId: string }[] }).previews;
    expect(previews.map((item) => item.buildId)).toEqual(expect.arrayContaining([first.buildId, second.buildId]));
    const design = await app.request(
      `http://example.test/api/v1/games/${ids.game}/previews/12/design?buildId=${encodeURIComponent(first.buildId)}`,
      { headers: asUser(ids.user) },
    );
    expect(design.status).toBe(200);
    expect((await answer(first.buildId)).status).toBe(200);
    expect(getRound(deps.db, ids.game, 'new-playable')?.verdict).toBeNull();
    expect(
      ((await (await list()).json()) as { previews: { buildId: string }[] }).previews.map((item) => item.buildId),
    ).not.toContain(first.buildId);
  });
  it('lists unanswered rounds and records older answers as feedback', async () => {
    const { deps, app } = setup();
    const row = {
      gameId: ids.game,
      track: 'art',
      category: 'art' as const,
      round: 1,
      sha: SHA,
      media: '[]',
      postedAt: '2026-11-14T00:00:00Z',
    };
    postRound(deps.db, { ...row, id: 'old', phase: 'mock', ticket: '12' });
    postRound(deps.db, { ...row, id: 'new', phase: 'build', ticket: '12' });
    postRound(deps.db, { ...row, id: 'other', phase: 'mock', ticket: '13', track: 'other' });
    postRound(deps.db, {
      ...row,
      id: 'old-format',
      phase: 'mock',
      ticket: '14',
      track: 'third',
      postedAt: '2026-11-14T00:00:00Z',
    });
    postRound(deps.db, {
      ...row,
      id: 'new-format',
      phase: 'build',
      ticket: '14',
      track: 'third',
      postedAt: '2026-11-14T00:00:00.001Z',
    });
    const list = async () =>
      (
        await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
          headers: asUser(ids.user),
        })
      ).json();
    expect(await list()).toMatchObject({
      rounds: [{ id: 'new-format' }, { id: 'old-format' }, { id: 'other' }, { id: 'new' }, { id: 'old' }],
    });
    const oldAnswer = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds/old/answer`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ verdict: 'approved' }),
    });
    expect(oldAnswer.status).toBe(200);
    expect(getRound(deps.db, ids.game, 'old')?.verdict).toBeNull();
    expect(
      (
        await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds/old/missing-media`, {
          method: 'POST',
          headers: asUser(ids.user),
        })
      ).status,
    ).toBe(409);
    deps.db
      .update(schema.reviewRounds)
      .set({ verdict: 'approved', verdictAt: row.postedAt, verdictSource: 'command' })
      .where(eq(schema.reviewRounds.id, 'new'))
      .run();
    expect(await list()).toMatchObject({ rounds: [{ id: 'new-format' }, { id: 'old-format' }, { id: 'other' }] });
  });
  it('does not expose unverified audio attached to a legacy sound round', async () => {
    const { deps, app } = setup();
    postRound(deps.db, {
      id: 'legacy-audio',
      gameId: ids.game,
      track: 'sound',
      phase: 'mock',
      category: 'sound',
      round: 1,
      ticket: '12',
      sha: SHA,
      media: JSON.stringify([{ kind: 'audio', ref: `sha256:${'a'.repeat(64)}` }]),
      postedAt: '2026-01-01',
    });
    const response = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
      headers: asUser(ids.user),
    });
    expect(await response.json()).toMatchObject({ rounds: [{ id: 'legacy-audio', media: [] }] });
  });
  it('includes open gameplay rounds only when requested, with their playable build reference', async () => {
    const { deps, app } = setup();
    postRound(deps.db, {
      id: 'round-game',
      gameId: ids.game,
      track: 'game',
      phase: 'play',
      category: 'gameplay',
      round: 1,
      ticket: '12',
      sha: SHA,
      media: JSON.stringify([{ kind: 'build', ref: 'preview-build' }]),
      postedAt: '2026-11-14T00:00:00Z',
    });
    const normal = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
      headers: asUser(ids.user),
    });
    expect(await normal.json()).toEqual({ rounds: [] });
    const included = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?includeGameplay=1`, {
      headers: asUser(ids.user),
    });
    expect(await included.json()).toMatchObject({
      rounds: [{ id: 'round-game', category: 'gameplay', buildId: 'preview-build' }],
    });
  });

  it('asks the worker for missing round media and refuses when media exists', async () => {
    const { deps, app, message } = setup();
    postRound(deps.db, {
      id: 'missing-round',
      gameId: ids.game,
      track: 'art',
      phase: 'concept',
      category: 'art',
      round: 1,
      ticket: '12',
      sha: SHA,
      media: '[]',
      postedAt: '2026-11-14T00:00:00Z',
    });
    const path = `/api/v1/games/${ids.game}/review-rounds/missing-round/missing-media`;
    expect((await app.request(path, { method: 'POST', headers: asUser(ids.user) })).status).toBe(200);
    expect(message).toHaveBeenCalledWith(
      '12',
      expect.stringContaining('missing media'),
      'review-media:missing-round',
      expect.any(AbortSignal),
    );
    deps.db
      .update(schema.reviewRounds)
      .set({ media: JSON.stringify([{ kind: 'still', ref: `sha256:${'a'.repeat(64)}` }]) })
      .where(eq(schema.reviewRounds.id, 'missing-round'))
      .run();
    const available = await app.request(path, { method: 'POST', headers: asUser(ids.user) });
    expect(available.status).toBe(409);
    expect(await available.json()).toMatchObject({ error: 'media_present' });
    expect(message).toHaveBeenCalledOnce();
  });

  it('asks for a missing playable but rejects a stale request when the preview exists', async () => {
    const { deps, app, upload, message } = setup();
    postRound(deps.db, {
      id: 'missing-playable',
      gameId: ids.game,
      track: 'game',
      phase: 'play',
      category: 'gameplay',
      round: 1,
      ticket: '12',
      sha: SHA,
      media: JSON.stringify([
        { kind: 'build', ref: 'preview-missing' },
        { kind: 'still', ref: `sha256:${'a'.repeat(64)}` },
      ]),
      postedAt: '2026-11-14T00:00:00Z',
    });
    const path = `/api/v1/games/${ids.game}/review-rounds/missing-playable/missing-media?kind=build`;
    expect((await app.request(path, { method: 'POST', headers: asUser(ids.user) })).status).toBe(200);
    expect(message).toHaveBeenCalledOnce();
    const preview = (await (await upload()).json()) as { buildId: string };
    deps.db
      .update(schema.reviewRounds)
      .set({ media: JSON.stringify([{ kind: 'build', ref: preview.buildId }]) })
      .where(eq(schema.reviewRounds.id, 'missing-playable'))
      .run();
    const available = await app.request(path, { method: 'POST', headers: asUser(ids.user) });
    expect(available.status).toBe(409);
    expect(await available.json()).toMatchObject({ error: 'media_present' });
    expect(message).toHaveBeenCalledOnce();
  });

  it('does not request media for a round superseded while finding its client', async () => {
    const { deps, app, message } = setup();
    const round = {
      gameId: ids.game,
      track: 'game',
      phase: 'play',
      category: 'gameplay',
      ticket: '12',
      sha: SHA,
      media: JSON.stringify([{ kind: 'build', ref: 'missing' }]),
    };
    postRound(deps.db, { ...round, id: 'old-round', round: 1, postedAt: '2026-11-14T00:00:00Z' });
    let release!: () => void;
    let started!: () => void;
    const clientStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const waitForClient = new Promise<void>((resolve) => {
      release = resolve;
    });
    deps.aiurClientForGame = vi.fn(async () => {
      started();
      await waitForClient;
      return { message } as never;
    });
    const response = app.request(`/api/v1/games/${ids.game}/review-rounds/old-round/missing-media?kind=build`, {
      method: 'POST',
      headers: asUser(ids.user),
    });
    await clientStarted;
    postRound(deps.db, { ...round, id: 'new-round', round: 2, postedAt: '2026-11-14T00:01:00Z' });
    release();
    expect((await response).status).toBe(409);
    expect(message).not.toHaveBeenCalled();
  });

  it('shows an art round and records the owner verdict exactly once', async () => {
    const { deps, app } = setup();
    enableTracks(deps);
    const image = await deps.blobStore.put(
      readFileSync(new URL('../build-chat/fixtures/tiny.png', import.meta.url)),
      'image/png',
    );
    const id = 'd9428888-122b-4b0e-b1c8-9f7900000010';
    const post = () =>
      app.request('http://example.test/internal/games/castle-game/review-rounds', {
        method: 'POST',
        headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          id,
          track: 'art',
          phase: 'concept',
          category: 'art',
          ticket: '12',
          sha: SHA,
          media: [
            { kind: 'still', ref: image.hash },
            { kind: 'still', ref: image.hash, role: 'target' },
          ],
        }),
      });
    deps.registry.reviewHold = async () => true;
    expect((await post()).status).toBe(409);
    let checks = 0;
    deps.registry.reviewHold = async () => ++checks > 1;
    expect((await post()).status).toBe(409);
    deps.registry.reviewHold = async () => false;
    expect((await post()).status).toBe(201);
    deps.registry.reviewHold = async () => true;
    expect((await post()).status).toBe(201);
    expect(getRound(deps.db, ids.game, id)?.effort).toBe('low');
    const list = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
      headers: asUser(ids.user),
    });
    expect(await list.json()).toMatchObject({
      rounds: [
        {
          id,
          media: [
            { kind: 'still', id: image.hash },
            { kind: 'still', role: 'target', id: image.hash },
          ],
        },
      ],
    });
    const answer = (verdict: string) =>
      app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds/${id}/answer`, {
        method: 'POST',
        headers: { ...asUser(ids.user), 'content-type': 'application/json' },
        body: JSON.stringify({ verdict, note: '  Keep\nthis.  ' }),
      });
    expect((await answer('needs_work')).status).toBe(200);
    expect((await answer('needs_work')).status).toBe(200);
    expect((await answer('approved')).status).toBe(409);
    expect(deps.db.select().from(schema.reviewRounds).get()).toMatchObject({
      verdict: 'needs_work',
      notes: '  Keep\nthis.  ',
    });
    expect(
      await (
        await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, { headers: asUser(ids.user) })
      ).json(),
    ).toEqual({ rounds: [] });
  });

  it('refuses a gameplay mock without a preview build', async () => {
    const { deps, app } = setup();
    enableTracks(deps);
    const image = await deps.blobStore.put(
      readFileSync(new URL('../build-chat/fixtures/tiny.png', import.meta.url)),
      'image/png',
    );
    const id = 'd9428888-122b-4b0e-b1c8-9f7900000011';
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        track: 'mock-game',
        phase: 'mock',
        category: 'gameplay',
        ticket: '12',
        sha: SHA,
        question: 'Which?',
        media: [{ kind: 'still', ref: image.hash }],
      }),
    });
    expect(response.status).toBe(400);
    const list = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
      headers: asUser(ids.user),
    });
    expect(await list.json()).toEqual({ rounds: [] });
  });

  it('hides legacy gameplay mocks without builds even when gameplay is included', async () => {
    const { deps, app } = setup();
    deps.db
      .insert(schema.reviewRounds)
      .values({
        id: 'legacy-gameplay-mock',
        gameId: ids.game,
        track: 'game',
        phase: 'mock',
        category: 'gameplay',
        round: 1,
        ticket: '12',
        sha: SHA,
        media: JSON.stringify([{ kind: 'still', ref: 'sha256:' + 'a'.repeat(64) }]),
        question: 'How?',
        postedAt: '2026-11-01T00:00:00Z',
      })
      .run();
    const response = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?includeGameplay=1`, {
      headers: asUser(ids.user),
    });
    expect(await response.json()).toEqual({ rounds: [] });
  });

  it('refuses a round from a ticket that does not own the phase', async () => {
    const { app, deps } = setup();
    enableTracks(deps);
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000004',
        track: 'art',
        phase: 'concept',
        category: 'art',
        ticket: '99',
        sha: SHA,
        media: [{ kind: 'still', ref: 'concept' }],
      }),
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: 'track_owner_mismatch' } });
  });

  it('rejects extra audio references attached to an art round', async () => {
    const { deps, app } = setup();
    enableTracks(deps);
    const image = await deps.blobStore.put(
      readFileSync(new URL('../build-chat/fixtures/tiny.png', import.meta.url)),
      'image/png',
    );
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000012',
        track: 'art',
        phase: 'concept',
        category: 'art',
        ticket: '12',
        sha: SHA,
        media: [
          { kind: 'still', ref: image.hash },
          { kind: 'audio', ref: image.hash },
        ],
      }),
    });
    expect(response.status).toBe(422);
  });
  it('does not let a gameplay track evade preview requirements by claiming another category', async () => {
    const { app, deps } = setup();
    enableTracks(deps);
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000005',
        track: 'game',
        phase: 'concept',
        category: 'art',
        ticket: '12',
        sha: SHA,
        media: [{ kind: 'still', ref: 'concept' }],
      }),
    });
    expect(response.status).toBe(422);
  });
  it('refuses a sound round when the declared capture does not exist', async () => {
    const { app, deps } = setup();
    enableTracks(deps);
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000003',
        track: 'sound',
        phase: 'cue',
        category: 'sound',
        ticket: '12',
        sha: SHA,
        media: [{ kind: 'clip', ref: `sha256:${'a'.repeat(64)}`, hasAudio: true }],
      }),
    });
    expect(response.status).toBe(422);
  });
  it('refuses a gameplay round without a real preview for its ticket and SHA', async () => {
    const { app, deps } = setup();
    enableTracks(deps);
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000002',
        track: 'game',
        phase: 'concept',
        category: 'gameplay',
        ticket: '12',
        sha: SHA,
        media: [{ kind: 'build', ref: 'preview-fake' }],
        question: 'Is it fun?',
      }),
    });
    expect(response.status).toBe(422);
    const id = 'd9428888-122b-4b0e-b1c8-9f7900000003';
    const unscoped = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        track: 'game',
        phase: 'concept',
        category: 'gameplay',
        ticket: '12',
        sha: SHA,
        media: [{ kind: 'build', ref: `live-${id}`, scenario: 'yard' }],
        question: 'Is it fun?',
      }),
    });
    expect(unscoped.status).toBe(422);
  });
  it('accepts an authorized live round and exposes its scenario for review', async () => {
    const { app, deps } = setup(true);
    enableTracks(deps);
    const id = 'd9428888-122b-4b0e-b1c8-9f7900000002';
    const response = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        track: 'game',
        phase: 'concept',
        category: 'gameplay',
        ticket: '12',
        sha: SHA,
        media: [{ kind: 'build', ref: `live-${id}`, scenario: 'yard' }],
        question: 'Is it fun?',
      }),
    });
    expect(response.status).toBe(201);
    const list = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?includeGameplay=1`, {
      headers: asUser(ids.user),
    });
    expect(await list.json()).toMatchObject({
      rounds: [{ buildId: `live-${id}`, playUrl: null, playUnchecked: true }],
    });
    deps.reviewPlayGate = () => ({ state: 'pass', generation: '00000000-0000-0000-0000-000000000000' });
    deps.reviewLiveVersion = async () => '00000000-0000-0000-0000-000000000000';
    const checked = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?includeGameplay=1`, {
      headers: asUser(ids.user),
    });
    expect(await checked.json()).toMatchObject({
      rounds: [
        { playUnchecked: false, playUrl: expect.stringContaining('/live/castle-game/12?scenario=yard&generation=') },
      ],
    });
    deps.reviewLiveVersion = async () => '11111111-1111-1111-1111-111111111111';
    const changed = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds?includeGameplay=1`, {
      headers: asUser(ids.user),
    });
    expect(await changed.json()).toMatchObject({ rounds: [{ playUrl: null, playUnchecked: true }] });
    const answer = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds/${id}/answer`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ verdict: 'approved' }),
    });
    expect(answer.status).toBe(200);
  });
  it('only schedules checks for this game on the configured app origin', async () => {
    const { app, deps } = setup(true);
    const gate = vi.fn(() => ({ state: 'checking' as const }));
    deps.reviewPlayGate = gate;
    const path = `/api/v1/games/${ids.game}/review-play-check?url=`;
    const hostile = await app.request(
      `http://example.test${path}${encodeURIComponent('https://elsewhere.example/g/game/play?build=b')}`,
      { headers: asUser(ids.user) },
    );
    expect(hostile.status).toBe(400);
    expect(gate).not.toHaveBeenCalled();
    const target = new URL(`/g/${ids.game}/review-play-test?build=b1&scenario=yard`, deps.config.appOrigin).href;
    const allowed = await app.request(`http://example.test${path}${encodeURIComponent(target)}`, {
      headers: asUser(ids.user),
    });
    expect(await allowed.json()).toEqual({ state: 'checking' });
    expect(gate).toHaveBeenCalledWith(target, undefined, ids.user);
  });
  it('pins a live check to the current generation before scheduling it', async () => {
    const { app, deps } = setup(true);
    deps.reviewLiveVersion = async () => '11111111-1111-1111-1111-111111111111';
    const gate = vi.fn(() => ({ state: 'checking' as const }));
    deps.reviewPlayGate = gate;
    const target = new URL('/live/castle-game/12?scenario=yard', deps.config.appOrigin).href;
    const response = await app.request(
      `http://example.test/api/v1/games/${ids.game}/review-play-check?url=${encodeURIComponent(target)}`,
      { headers: asUser(ids.user) },
    );
    expect(await response.json()).toEqual({ state: 'checking' });
    expect(gate).toHaveBeenCalledWith(`${target}&generation=11111111-1111-1111-1111-111111111111`, undefined, ids.user);
  });
  it('records a verdict against the posted build and retains the prior build', async () => {
    const { deps, app, upload, answer, message, publishLog } = setup();
    enableTracks(deps);
    const first = (await (await upload()).json()) as { buildId: string };
    const posted = await app.request('http://example.test/internal/games/castle-game/review-rounds', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
        track: 'game',
        phase: 'concept',
        category: 'gameplay',
        ticket: '12',
        sha: SHA,
        media: [{ kind: 'build', ref: first.buildId }],
        question: 'Is it fun?',
      }),
    });
    expect(posted.status).toBe(201);
    expect(publishLog).toHaveBeenCalledOnce();
    expect((await answer(first.buildId, '  Keep this\nexactly.  ')).status).toBe(200);
    expect(message).not.toHaveBeenCalled();
    expect(deps.db.select().from(schema.reviewRounds).get()).toMatchObject({
      verdict: 'approved',
      notes: '  Keep this\nexactly.  ',
      verdictSource: 'preview',
    });
    const before = (await (
      await app.request(`http://example.test/api/v1/games/${ids.game}/editor/previews`, {
        headers: { ...asUser(ids.user), cookie: 'session=test' },
      })
    ).json()) as { previews: { accessId: string }[] };
    expect((await upload()).status).toBe(201);
    expect(existsSync(join(previewDirectory(deps, ids.game, first.buildId), 'index.html'))).toBe(true);
    const history = await listPreviewHistory(deps, ids.game);
    expect(history.map(({ buildId }) => buildId)).toEqual([first.buildId]);
    const historyAccessId = bindPreview(
      deps,
      ids.game,
      history[0]!.accessId,
      ids.user,
      new Headers({ cookie: 'session=test' }),
    );
    expect(historyAccessId).not.toBe(before.previews[0]?.accessId);
    const host = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: 'https://app.example.test',
      version: 'test',
      authorize: async ({ preview }) => !!preview,
      resolvePreview: (game, accessId) => validPreview(deps, game, accessId),
    });
    expect((await host.request(`/p/${ids.game}/${before.previews[0]!.accessId}/index.html`)).status).toBe(404);
    expect((await host.request(`/p/${ids.game}/${historyAccessId}/index.html`)).status).toBe(200);
  });
});

describe('preview builds', () => {
  it.each(['https://', 'ssh://git@'])('seeds only the granted fork game cache via %s', (origin) => {
    const home = mkdtempSync(join(tmpdir(), 'fork-cache-grant-'));
    try {
      const workspace = join(home, 'workspace');
      const store = join(home, 'store');
      const bin = join(home, 'bin');
      const repoHash = createHash('sha256').update(REPO.toLowerCase()).digest('hex');
      const otherHash = createHash('sha256').update('other-org/other-repo').digest('hex');
      const seed = join(home, '.config', 'ogm', 'npm-cache');
      const ownCache = join(seed, repoHash, 'castle-game');
      const otherCache = join(seed, otherHash, 'castle-game');
      const unscopedCache = join(seed, 'castle-game');
      const sharedCache = join(store, 'npm-cache', repoHash, 'castle-game');
      mkdirSync(workspace);
      mkdirSync(bin);
      mkdirSync(ownCache, { recursive: true });
      mkdirSync(otherCache, { recursive: true });
      mkdirSync(unscopedCache, { recursive: true });
      mkdirSync(sharedCache, { recursive: true });
      writeFileSync(join(ownCache, 'package'), 'own-cache');
      writeFileSync(join(sharedCache, 'package'), 'shared-cache');
      writeFileSync(join(otherCache, 'private'), 'other-repository-cache');
      writeFileSync(join(unscopedCache, 'private'), 'unscoped-cache');
      symlinkSync(join(otherCache, 'private'), join(ownCache, 'link'));
      writeFileSync(join(workspace, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
      writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho \'{"state":"open","labels":[{"name":"game:castle-game"}]}\'\n', {
        mode: 0o755,
      });
      writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(store)}\n`, { mode: 0o755 });
      const hook = fileURLToPath(new URL('../../../../scripts/preview/repository-hook.ts', import.meta.url));
      const options = {
        cwd: workspace,
        env: {
          HOME: home,
          PATH: `${bin}:/usr/bin:/bin`,
          AIUR_HOOK_TICKET_IDENTIFIER: '12',
          THIS_REPOSITORY_URL: `${origin}github.com/${REPO.toUpperCase()}.git`,
        },
      };
      execFileSync(process.execPath, [hook, 'create'], options);
      expect(readFileSync(join(workspace, '.gm/cache/npm/package'), 'utf8')).toBe('own-cache');
      expect(existsSync(join(workspace, '.gm/cache/npm/link'))).toBe(false);
      expect(existsSync(join(workspace, '.gm/cache/npm/private'))).toBe(false);

      const simulateRenameFailure = join(home, 'rename-error.mjs');
      writeFileSync(
        simulateRenameFailure,
        `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (basename(to) === 'npm' && !basename(from).startsWith('.npm-old-')) {
    throw new Error('simulated cache promotion failure');
  }
  rename(from, to);
};
syncBuiltinESMExports();
`,
      );
      writeFileSync(join(ownCache, 'package'), 'updated-cache');
      const failedRefresh = spawnSync(process.execPath, ['--import', simulateRenameFailure, hook, 'create'], {
        ...options,
        encoding: 'utf8',
      });
      expect(failedRefresh.status).toBe(1);
      expect(failedRefresh.stderr).toContain('simulated cache promotion failure');
      expect(readFileSync(join(workspace, '.gm/cache/npm/package'), 'utf8')).toBe('own-cache');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('puts a standalone job preview on the branch that owns the ticket', async () => {
    const { deps, upload, editorList } = setup();
    deps.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, ids.game)).run();
    deps.db
      .update(schema.jobs)
      .set({ branchId: 'b_side', aiurRepo: REPO, aiurIssueNumber: 12 })
      .where(eq(schema.jobs.id, ids.job))
      .run();
    expect((await upload()).status).toBe(201);
    expect(await (await editorList()).json()).toMatchObject({ previews: [{ branchId: 'b_side' }] });
  });

  it('finds the job branch for an additional ticket in a standalone repository', async () => {
    const { deps, upload, editorList } = setup();
    deps.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, ids.game)).run();
    deps.db
      .update(schema.jobs)
      .set({ branchId: 'b_side', aiurRepo: REPO, aiurIssueNumber: 11 })
      .where(eq(schema.jobs.id, ids.job))
      .run();
    deps.db
      .insert(schema.jobTickets)
      .values({ jobId: ids.job, key: 'second', issueNumber: 12, repo: REPO, sig: 'sig' })
      .run();
    expect((await upload()).status).toBe(201);
    expect(await (await editorList()).json()).toMatchObject({ previews: [{ branchId: 'b_side' }] });
  });

  it('requires a signed-in user before issuing live access', async () => {
    const { app } = setup();
    expect((await app.request(`http://example.test/api/v1/games/${ids.game}/live/12`)).status).toBe(401);
  });
  it('rejects closed tickets and changed game labels', async () => {
    let state = 'open';
    let label = 'game:castle-game';
    const verify = previewTicketVerifier(
      'fixture',
      async () => new Response(JSON.stringify({ state, labels: [{ name: label }] })),
    );
    expect(await verify(REPO, '12', 'castle-game', true)).toBe(true);
    state = 'closed';
    expect(await verify(REPO, '12', 'castle-game', true)).toBe(false);
    state = 'open';
    label = 'game:other-game';
    expect(await verify(REPO, '12', 'castle-game', true)).toBe(false);
    label = '';
    const noLabel = previewTicketVerifier(
      'fixture',
      async () => new Response(JSON.stringify({ state: 'open', labels: [] })),
    );
    expect(await noLabel(REPO, '12', 'castle-game', false)).toBe(true);
    expect(await noLabel(REPO, '12', 'castle-game', true)).toBe(false);
  });
  it('publishes from a shared repository daemon workspace using its host hook', async () => {
    const { deps } = setup();
    const home = mkdtempSync(join(tmpdir(), 'preview-repo-relay-'));
    try {
      const workspace = join(home, 'workspaces', '12');
      mkdirSync(workspace, { recursive: true });
      execFileSync('git', ['init', '-q', workspace]);
      execFileSync('git', ['-C', workspace, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`]);
      const hook = fileURLToPath(new URL('../../../../scripts/preview/repository-hook.ts', import.meta.url));
      const bin = join(home, 'bin');
      mkdirSync(bin);
      writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '{"state":"open","labels":[{"name":"game:castle-game"}]}'\n`);
      chmodSync(join(bin, 'gh'), 0o755);
      const hookOptions = {
        cwd: workspace,
        env: {
          HOME: home,
          PATH: `${bin}:/usr/bin:/bin`,
          AIUR_HOOK_TICKET_IDENTIFIER: '12',
          THIS_REPOSITORY_URL: `https://github.com/${REPO}.git`,
        },
      };
      execFileSync(process.execPath, [hook, 'create'], hookOptions);
      const token = (JSON.parse(readFileSync(join(workspace, '.gm/context/preview.json'), 'utf8')) as { token: string })
        .token;
      const logo = await deps.blobStore.put(Buffer.from('selected logo'), 'image/png');
      const logoRequest = randomUUID();
      deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue');
      deps.db
        .insert(schema.newGameLogoRequests)
        .values({
          id: logoRequest,
          ownerId: ids.user,
          title: 'Castle Game',
          status: 'pending',
          createdAt: new Date().toISOString(),
        })
        .run();
      deps.db
        .update(schema.games)
        .set({ newGameLogo: { requestId: logoRequest, index: null } })
        .where(eq(schema.games.id, ids.game))
        .run();
      // The planner's creator is a signed-up maker (core#2272: no family membership to check).
      seedAccounts(deps, [
        { kind: 'user', userId: ids.user, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
      ]);
      const dir = join(workspace, '.gm/preview');
      mkdirSync(dir);
      deps.db
        .insert(schema.jobs)
        .values({
          id: 'j_planner',
          gameId: ids.game,
          branchId: 'main',
          creatorId: ids.user,
          kind: 'new_game',
          aiurRepo: REPO,
          aiurIssueNumber: 12,
          complexity: 1,
          state: 'filed',
          start: 'now',
          slot: 'new_game',
          plan: '{}',
          reservation: '{}',
          hardCapMicroUsd: 1,
          createdAt: '2026-11-13T00:00:00Z',
          updatedAt: '2026-11-13T00:00:00Z',
        })
        .run();
      deps.db
        .insert(schema.jobTickets)
        .values({
          jobId: 'j_planner',
          key: 'new-game-plan',
          issueNumber: 12,
          repo: REPO,
          sig: 'sig',
        })
        .run();
      const contextRequest = randomUUID();
      writeFileSync(
        join(dir, `${contextRequest}.json`),
        JSON.stringify({
          state: 'pending',
          token,
          ticket: '12',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
          kind: 'new-game-context',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${contextRequest}.response`), 'utf8'))).toMatchObject({
        state: 'done',
        result: expect.objectContaining({ request: 'j_planner', logoStatus: 'pending' }),
      });
      deps.registry.plannerBaseVerifier = vi.fn().mockResolvedValue(true);
      const submitChild = async (key: string) => {
        const requestId = randomUUID();
        writeFileSync(
          join(dir, `${requestId}.json`),
          JSON.stringify({
            state: 'pending',
            token,
            ticket: '12',
            slug: 'castle-game',
            sha: SHA,
            branch: 'main',
            kind: 'new-game-child',
            plannerBranch: 'aiur/12',
            child: {
              key,
              role: 'role:gameplay',
              decisions: [],
              complexity: 1,
              firstPlayable: true,
              plan: {
                title: 'Starter',
                summary: 'Build the starter',
                scope: { included: [], excluded: [] },
                tickets: [{ key: 'build', skills: [], dependsOn: [], acceptanceCriteria: ['playable'] }],
              },
            },
          }),
        );
        await scanPreviewRelay(deps, home, async () => true);
        return JSON.parse(readFileSync(join(dir, `${requestId}.response`), 'utf8'));
      };
      const submitted = await submitChild('starter');
      expect(submitted).toMatchObject({ state: 'done', result: { jobId: expect.any(String) } });
      expect(await submitChild('extra')).toMatchObject({ state: 'failed', error: 'planner_ticket_limit' });
      deps.db
        .insert(schema.jobTickets)
        .values({ jobId: submitted.result.jobId, key: 'build', issueNumber: 13, repo: REPO, sig: 'child' })
        .run();
      const childWorkspace = join(home, 'workspaces', '13');
      mkdirSync(childWorkspace, { recursive: true });
      execFileSync('git', ['init', '-q', childWorkspace]);
      execFileSync(process.execPath, [hook, 'create'], {
        ...hookOptions,
        cwd: childWorkspace,
        env: { ...hookOptions.env, AIUR_HOOK_TICKET_IDENTIFIER: '13' },
      });
      const childToken = JSON.parse(readFileSync(join(childWorkspace, '.gm/context/preview.json'), 'utf8')).token;
      const childDir = join(childWorkspace, '.gm/preview');
      mkdirSync(childDir);
      const notAdmitted = randomUUID();
      writeFileSync(
        join(childDir, `${notAdmitted}.json`),
        JSON.stringify({
          state: 'pending',
          token: childToken,
          ticket: '13',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
          kind: 'planner-worker-context',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(childDir, `${notAdmitted}.response`), 'utf8')).state).toBe('failed');
      deps.db.update(schema.jobs).set({ state: 'admitted' }).where(eq(schema.jobs.id, submitted.result.jobId)).run();
      const childRequest = randomUUID();
      writeFileSync(
        join(childDir, `${childRequest}.json`),
        JSON.stringify({
          state: 'pending',
          token: childToken,
          ticket: '13',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
          kind: 'planner-worker-context',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(childDir, `${childRequest}.response`), 'utf8'))).toMatchObject({
        state: 'done',
        result: { plannerChild: true, base: { branch: `ogm/planner-checkpoints/${SHA}`, sha: SHA }, answers: [] },
      });
      const readLogo = async (ticket: string) => {
        const id = randomUUID();
        writeFileSync(
          join(childDir, `${id}.json`),
          JSON.stringify({
            state: 'pending',
            token: childToken,
            ticket,
            slug: 'castle-game',
            sha: SHA,
            branch: 'main',
            kind: 'game-logo',
          }),
        );
        await scanPreviewRelay(deps, home, async () => true);
        return JSON.parse(readFileSync(join(childDir, `${id}.response`), 'utf8'));
      };
      expect(await readLogo('13')).toEqual({ state: 'done', result: { status: 'pending' } });
      const setLogo = (status: 'failed' | 'ready') =>
        deps.db
          .update(schema.newGameLogoRequests)
          .set({
            status,
            generated: status === 'ready' ? { hashes: [logo.hash], source: 'mock-broker/codex-cli' } : null,
          })
          .where(eq(schema.newGameLogoRequests.id, logoRequest))
          .run();
      setLogo('failed');
      expect(await readLogo('13')).toEqual({ state: 'done', result: { status: 'failed' } });
      setLogo('ready');
      expect(await readLogo('13')).toEqual({
        state: 'done',
        result: { data: Buffer.from('selected logo').toString('base64') },
      });
      expect(await readLogo('12')).toEqual({ state: 'failed', error: 'preview upload refused' });
      const wrongTicket = randomUUID();
      writeFileSync(
        join(dir, `${wrongTicket}.json`),
        JSON.stringify({
          state: 'pending',
          token,
          ticket: '13',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
          kind: 'new-game-context',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${wrongTicket}.response`), 'utf8')).state).toBe('failed');
      const wrongChild = randomUUID();
      writeFileSync(
        join(dir, `${wrongChild}.json`),
        JSON.stringify({
          state: 'pending',
          token,
          ticket: '13',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
          kind: 'planner-worker-context',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${wrongChild}.response`), 'utf8')).state).toBe('failed');
      const id = randomUUID();
      writeFileSync(join(dir, `${id}.tgz`), archive());
      writeFileSync(
        join(dir, `${id}.json`),
        JSON.stringify({ state: 'pending', token, ticket: '12', slug: 'castle-game', sha: SHA, branch: 'main' }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${id}.response`), 'utf8')).state).toBe('done');
      const [owner, repo] = REPO.split('/');
      deps.db
        .insert(schema.games)
        .values({
          id: 'g_shared_other',
          ownerId: ids.user,
          title: 'Other',
          slug: 'shared-other',
          githubPath: 'games/shared-other',
          githubOwner: owner,
          githubRepo: repo,
          visibility: 'private',
          repoVisibility: 'private',
          createdAt: '2026-11-13T00:00:00.000Z',
        })
        .run();
      const otherGame = randomUUID();
      writeFileSync(join(dir, `${otherGame}.tgz`), archive());
      writeFileSync(
        join(dir, `${otherGame}.json`),
        JSON.stringify({ state: 'pending', token, ticket: '12', slug: 'shared-other', sha: SHA, branch: 'main' }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${otherGame}.response`), 'utf8')).state).toBe('failed');
      vi.useFakeTimers();
      try {
        vi.advanceTimersByTime(100 * 60 * 1000);
        await scanPreviewRelay(deps, home, async () => true);
        const refreshed = (
          JSON.parse(readFileSync(join(workspace, '.gm/context/preview.json'), 'utf8')) as { token: string }
        ).token;
        expect(refreshed).not.toBe(token);
      } finally {
        vi.useRealTimers();
      }
      const closed = randomUUID();
      writeFileSync(join(dir, `${closed}.tgz`), archive());
      writeFileSync(
        join(dir, `${closed}.json`),
        JSON.stringify({ state: 'pending', token, ticket: '12', slug: 'castle-game', sha: SHA, branch: 'main' }),
      );
      await scanPreviewRelay(deps, home, async () => false);
      expect(JSON.parse(readFileSync(join(dir, `${closed}.response`), 'utf8')).state).toBe('failed');
      execFileSync('git', ['-C', workspace, 'remote', 'set-url', 'origin', 'https://github.com/example/other.git']);
      execFileSync(process.execPath, [hook, 'remove'], hookOptions);
      const revoked = randomUUID();
      writeFileSync(join(dir, `${revoked}.tgz`), archive());
      writeFileSync(
        join(dir, `${revoked}.json`),
        JSON.stringify({ state: 'pending', token, ticket: '12', slug: 'castle-game', sha: SHA, branch: 'main' }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(existsSync(join(dir, `${revoked}.response`))).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it('scans checkout roots without descending into their contents and discovers moved workspaces', async () => {
    const { deps } = setup();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: REPO,
        checkoutPath: '/fixture',
        unit: 'fixture',
        envFile: '/fixture',
        port: 12345,
        status: 'running',
        createdAt: '2026-11-13T00:00:00.000Z',
      })
      .run();
    const home = mkdtempSync(join(tmpdir(), 'preview-relay-scan-'));
    try {
      const root = join(home, '.local/share/ogm/daemons/castle-game/workspaces', REPO);
      const worktree = join(root, '12');
      const checkout = join(root, '13');
      const legacy = join(root, 'legacy', '14');
      const output = join(worktree, 'build', 'nested');
      mkdirSync(output, { recursive: true });
      mkdirSync(join(checkout, '.git'), { recursive: true });
      mkdirSync(join(checkout, 'src', 'nested'), { recursive: true });
      writeFileSync(join(worktree, '.git'), 'gitdir: /fixture/git/worktrees/12\n');

      const pending = (workspace: string) => {
        const dir = join(workspace, '.gm', 'preview');
        mkdirSync(dir, { recursive: true });
        const id = randomUUID();
        writeFileSync(join(dir, `${id}.json`), JSON.stringify({ state: 'pending' }));
        return join(dir, `${id}.response`);
      };
      const nestedResponse = pending(output);
      const legacyResponse = pending(legacy);
      const initial = await scanPreviewRelay(deps, home);
      expect(existsSync(nestedResponse)).toBe(false);
      expect(existsSync(legacyResponse)).toBe(true);
      expect(existsSync(join(worktree, '.gm'))).toBe(false);
      expect(initial).toEqual({ directoriesVisited: 7, worktreesFound: 2, repositoryGrants: 0 });

      const lateResponse = pending(worktree);
      await scanPreviewRelay(deps, home);
      expect(existsSync(lateResponse)).toBe(true);

      const moved = join(root, '15');
      renameSync(worktree, moved);
      rmSync(checkout, { recursive: true });
      const movedResponse = pending(moved);
      expect(await scanPreviewRelay(deps, home)).toEqual({ ...initial, directoriesVisited: 6, worktreesFound: 1 });
      expect(existsSync(movedResponse)).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it('publishes a scoped workspace request without network or a registered job', async () => {
    const { deps } = setup();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: REPO,
        checkoutPath: '/fixture',
        unit: 'fixture',
        envFile: '/fixture',
        port: 12345,
        status: 'running',
        createdAt: '2026-11-13T00:00:00.000Z',
      })
      .run();
    const home = mkdtempSync(join(tmpdir(), 'preview-relay-'));
    try {
      const secretDir = join(home, '.config/ogm/daemons/castle-game');
      mkdirSync(secretDir, { recursive: true });
      writeFileSync(join(secretDir, 'hook-secret'), SECRET);
      const dir = join(home, '.local/share/ogm/daemons/castle-game/workspaces/12/.gm/preview');
      mkdirSync(dir, { recursive: true });
      const grant = randomUUID();
      const workspace = join(dir, '..', '..');
      writeFileSync(join(workspace, '.git'), 'gitdir: /fixture/git/worktrees/12\n');
      const grantDir = join(secretDir, 'preview-grants');
      mkdirSync(grantDir);
      const grantPath = join(grantDir, `${createHash('sha256').update(workspace).digest('hex')}.json`);
      writeFileSync(grantPath, JSON.stringify({ ticket: '12', grant }));
      const id = randomUUID();
      writeFileSync(join(dir, `${id}.tgz`), archive());
      writeFileSync(
        join(dir, `${id}.json`),
        JSON.stringify({
          state: 'pending',
          token: mintPreviewToken(SECRET, '12', grant, 'castle-game'),
          ticket: '12',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      const reply = JSON.parse(readFileSync(join(dir, `${id}.response`), 'utf8')) as {
        state: string;
        gameId: string;
        buildId: string;
      };
      expect(reply.state).toBe('done');
      expect(reply.gameId).toBe(ids.game);
      expect(existsSync(join(previewDirectory(deps, ids.game, reply.buildId), 'index.html'))).toBe(true);
      const other = randomUUID();
      writeFileSync(join(dir, `${other}.tgz`), archive());
      writeFileSync(
        join(dir, `${other}.json`),
        JSON.stringify({
          state: 'pending',
          token: mintPreviewToken(SECRET, '12', grant, 'castle-game'),
          ticket: '13',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${other}.response`), 'utf8')).state).toBe('failed');
      const [owner, repo] = REPO.split('/');
      deps.db
        .insert(schema.games)
        .values({
          id: 'g_other',
          ownerId: ids.user,
          title: 'Other',
          slug: 'other-game',
          githubPath: 'games/other-game',
          githubOwner: owner,
          githubRepo: repo,
          visibility: 'private',
          repoVisibility: 'private',
          createdAt: '2026-11-13T00:00:00.000Z',
        })
        .run();
      const crossGame = randomUUID();
      writeFileSync(join(dir, `${crossGame}.tgz`), archive());
      writeFileSync(
        join(dir, `${crossGame}.json`),
        JSON.stringify({
          state: 'pending',
          token: mintPreviewToken(SECRET, '12', grant, 'castle-game'),
          ticket: '12',
          slug: 'other-game',
          sha: SHA,
          branch: 'main',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${crossGame}.response`), 'utf8')).state).toBe('failed');
      const anotherDir = join(home, '.local/share/ogm/daemons/castle-game/workspaces/another/.gm/preview');
      mkdirSync(anotherDir, { recursive: true });
      const replay = randomUUID();
      writeFileSync(join(anotherDir, `${replay}.tgz`), archive());
      writeFileSync(
        join(anotherDir, `${replay}.json`),
        JSON.stringify({
          state: 'pending',
          token: mintPreviewToken(SECRET, '12', grant, 'castle-game'),
          ticket: '12',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(anotherDir, `${replay}.response`), 'utf8')).state).toBe('failed');
      const outside = join(home, 'outside');
      const validRequest = JSON.stringify({
        state: 'pending',
        token: mintPreviewToken(SECRET, '12', grant, 'castle-game'),
        ticket: '12',
        slug: 'castle-game',
        sha: SHA,
        branch: 'main',
      });
      writeFileSync(outside, validRequest);
      const symlink = randomUUID(),
        hardlink = randomUUID();
      symlinkSync(outside, join(dir, `${symlink}.json`));
      linkSync(outside, join(dir, `${hardlink}.json`));
      writeFileSync(join(dir, `${symlink}.tgz`), archive());
      writeFileSync(join(dir, `${hardlink}.tgz`), archive());
      await scanPreviewRelay(deps, home, async () => true);
      expect(existsSync(join(dir, `${symlink}.response`))).toBe(false);
      expect(existsSync(join(dir, `${hardlink}.response`))).toBe(false);
      expect(readFileSync(outside, 'utf8')).toBe(validRequest);
      rmSync(grantPath);
      const revoked = randomUUID();
      writeFileSync(join(dir, `${revoked}.tgz`), archive());
      writeFileSync(
        join(dir, `${revoked}.json`),
        JSON.stringify({
          state: 'pending',
          token: mintPreviewToken(SECRET, '12', grant, 'castle-game'),
          ticket: '12',
          slug: 'castle-game',
          sha: SHA,
          branch: 'main',
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${revoked}.response`), 'utf8')).state).toBe('failed');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it('verifies scoped tokens across API restarts and rejects rotation', async () => {
    const { deps } = setup();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: REPO,
        checkoutPath: '/fixture',
        unit: 'fixture',
        envFile: '/fixture',
        port: 12345,
        status: 'running',
        createdAt: '2026-11-13T00:00:00.000Z',
      })
      .run();
    const home = mkdtempSync(join(tmpdir(), 'preview-token-'));
    const dir = join(home, '.config/ogm/daemons/castle-game');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'hook-secret'), SECRET);
    const grant = randomUUID();
    const token = mintPreviewToken(SECRET, '12', grant, 'castle-game');
    expect(await hookPreviewToken(home)(token, deps)).toMatchObject({ repo: REPO, ticket: '12' });
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(365 * 24 * 60 * 60 * 1000);
      expect(await hookPreviewToken(home)(token, deps)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(await hookPreviewToken(home)(`${token}x`, deps)).toBeNull();
    writeFileSync(join(dir, 'hook-secret'), 'rotated');
    expect(await hookPreviewToken(home)(token, deps)).toBeNull();
    rmSync(home, { recursive: true, force: true });
  });
  it('keeps an answered preview available to its branch with a rotated access token', async () => {
    const { deps, upload, list, editorList, answer } = setup();
    const build = (await (await upload('12', SECRET, archive(), 'branch-a')).json()) as { buildId: string };
    const before = (await (await editorList()).json()) as { previews: { branchId: string; accessId: string }[] };
    expect(before.previews[0]?.branchId).toBe('branch-a');
    expect((await answer(build.buildId)).status).toBe(200);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toHaveLength(0);
    const after = (await (await editorList()).json()) as { previews: { branchId: string; accessId: string }[] };
    expect(after.previews[0]?.branchId).toBe('branch-a');
    expect(after.previews[0]?.accessId).not.toBe(before.previews[0]?.accessId);
    expect(existsSync(join(previewDirectory(deps, ids.game, build.buildId), 'index.html'))).toBe(true);
    const host = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: 'https://app.example.test',
      version: 'test',
      authorize: async ({ preview }) => !!preview,
      resolvePreview: (game, accessId) => validPreview(deps, game, accessId),
    });
    expect((await host.request(`/p/${ids.game}/${before.previews[0]!.accessId}/index.html`)).status).toBe(404);
    expect((await host.request(`/p/${ids.game}/${after.previews[0]!.accessId}/index.html`)).status).toBe(200);
  });
  it('omits an old answered preview whose build was already removed', async () => {
    const { deps, upload, editorList, answer } = setup();
    const build = (await (await upload()).json()) as { buildId: string };
    expect((await answer(build.buildId)).status).toBe(200);
    rmSync(previewDirectory(deps, ids.game, build.buildId), { recursive: true, force: true });
    expect(((await (await editorList()).json()) as { previews: unknown[] }).previews).toEqual([]);
  });
  it('keeps the live branch untouched, serves the new build, and sends a verdict once', async () => {
    const { deps, app, upload, list, answer, message } = setup();
    expect((await upload('12', 'wrong')).status).toBe(401);
    expect((await app.request(`http://example.test/api/v1/games/${ids.game}/previews`)).status).toBe(401);
    const response = await upload();
    expect(response.status).toBe(201);
    const preview = (await response.json()) as { buildId: string };
    expect(readFileSync(join(previewDirectory(deps, ids.game, preview.buildId), 'index.html'), 'utf8')).toContain(
      'Fixture',
    );
    expect(deps.db.select().from(schema.builds).all()).toEqual([]);
    expect(
      deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()?.latestBuildId,
    ).toBeNull();
    expect((await list()).status).toBe(200);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toHaveLength(1);
    expect((await answer(preview.buildId)).status).toBe(200);
    expect(message).toHaveBeenCalledWith(
      '12',
      `Preview review of ${preview.buildId}: looks right.\nGreat`,
      `preview:${preview.buildId}`,
      expect.any(AbortSignal),
    );
    expect((await answer(preview.buildId)).status).toBe(409);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toHaveLength(0);
    expect(message).toHaveBeenCalledTimes(1);
  });

  it('reopens on a new push and rejects a verdict for the superseded build', async () => {
    const { upload, list, answer, message } = setup();
    const first = (await (await upload()).json()) as { buildId: string };
    const second = (await (await upload()).json()) as { buildId: string };
    expect(second.buildId).not.toBe(first.buildId);
    expect((await answer(first.buildId)).status).toBe(409);
    expect(message).not.toHaveBeenCalled();
    expect(
      ((await (await list()).json()) as { previews: { buildId: string }[] }).previews.map((p) => p.buildId),
    ).toEqual([second.buildId]);
    expect((await answer(second.buildId)).status).toBe(200);
    expect((await upload()).status).toBe(201);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toHaveLength(1);
  });

  it('keeps a failed delivery in the queue', async () => {
    const { upload, list, answer, message } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    message.mockRejectedValueOnce(new Error('offline'));
    expect((await answer(preview.buildId)).status).toBe(500);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toHaveLength(1);
    expect((await answer(preview.buildId)).status).toBe(200);
  });

  it('keeps an uncertain delivery open for an idempotent retry', async () => {
    const { upload, list, answer, message } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    message.mockResolvedValueOnce({ warning: 'outcome_unknown' });
    expect((await answer(preview.buildId)).status).toBe(500);
    expect(((await (await list()).json()) as { previews: unknown[] }).previews).toHaveLength(1);
    expect((await answer(preview.buildId, 'Changed')).status).toBe(409);
    expect(message).toHaveBeenCalledTimes(1);
    expect((await answer(preview.buildId)).status).toBe(200);
    expect(message.mock.calls[0]?.[2]).toBe(message.mock.calls[1]?.[2]);
  });
  it('asks for a re-review when a needs-work answer carries no flag', async () => {
    const { app, upload, message } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    const response = await app.request(`http://example.test/api/v1/games/${ids.game}/previews/12/answer`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ buildId: preview.buildId, verdict: 'needs work', note: 'Fix it' }),
    });
    expect(response.status).toBe(200);
    expect(message.mock.calls[0]?.[1]).toContain('Re-review: required.');
  });
  it('retries a legacy pending needs-work answer without changing its message', async () => {
    const { deps, upload, message } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    const legacy = `Preview review of ${preview.buildId}: needs work.\nFix it`;
    message.mockResolvedValueOnce({ warning: 'outcome_unknown' });
    await expect(answerPreview(deps, ids.game, '12', preview.buildId, legacy, 'needs work', 'Fix it')).rejects.toThrow(
      'preview_delivery_unknown',
    );
    const modern = `${legacy}\nRe-review: unchecked; use discretion.`;
    await expect(
      answerPreview(deps, ids.game, '12', preview.buildId, modern, 'needs work', 'Fix it', false),
    ).resolves.toBe(true);
    expect(message.mock.calls[1]?.[1]).toBe(legacy);
  });
  it('reworks a waiting ticket with a standalone preview verdict', async () => {
    const { deps, upload } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    const rework = vi.fn().mockResolvedValue(undefined);
    deps.registry.reviewLabels = async () => ['agent:human-review'];
    deps.aiurClientForGame = vi.fn(async () => ({ rework }) as never);
    await expect(
      answerPreview(deps, ids.game, '12', preview.buildId, 'Needs work: soften edges', 'needs work', 'soften edges'),
    ).resolves.toBe(true);
    expect(rework).toHaveBeenCalledWith('12', expect.stringContaining('soften edges'), `preview:${preview.buildId}`);
  });
  it('backfills older previews and refuses a conflicting verdict after an interrupted write', async () => {
    const { deps, upload, message } = setup();
    const preview = (await (await upload()).json()) as { buildId: string };
    const latestKey = `review:latest-preview:${ids.game}:12`;
    deps.db.delete(schema.appMeta).where(eq(schema.appMeta.key, latestKey)).run();
    const text = `Preview review of ${preview.buildId}: needs work.\nFix it\nRe-review: unchecked; use discretion.`;
    message.mockRejectedValueOnce(new Error('offline'));
    await expect(
      answerPreview(deps, ids.game, '12', preview.buildId, text, 'needs work', 'Fix it', false),
    ).rejects.toThrow('offline');
    expect(deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, latestKey)).get()?.value).toBe(
      preview.buildId,
    );
    await expect(
      answerPreview(deps, ids.game, '12', preview.buildId, text, 'needs work', 'Fix it', true),
    ).rejects.toThrow('preview_verdict_conflict');
    expect(message).toHaveBeenCalledTimes(1);
  });
  it('protects preview files and private cache-plan assets with a revocable capability', async () => {
    const { deps, upload, list } = setup();
    const files = builtFiles();
    const bytes = Buffer.from('preview image');
    const hash = createHash('sha256').update(bytes).digest('hex');
    mkdirSync(join(files, 'a'));
    writeFileSync(join(files, 'a', `${hash}.png`), bytes);
    writeFileSync(
      join(files, 'assets', 'manifest.json'),
      JSON.stringify({ files: { [`/a/${hash}.png`]: {} }, assets: { hero: { file: { '*': `/a/${hash}.png` } } } }),
    );
    const phase = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: bytes.length, files: 1 },
      stream: { bytes: 0, files: 0 },
    });
    writeFileSync(
      join(files, 'assets', 'cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: '',
        buildId: '',
        built: '2026-11-02T20:00:00.000Z',
        sdkVersion: '',
        tiers: ['desktop'],
        entries: [
          { sha256: hash, url: `/a/${hash}.png`, bytes: bytes.length, kind: 'sprite', phase: 'ready', tiers: ['*'] },
        ],
        totals: { desktop: phase(), mobile: phase(), low: phase() },
      }),
    );
    const body = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
    const response = await upload('12', SECRET, body);
    expect(response.status).toBe(201);
    const preview = (await response.json()) as { buildId: string; accessId?: string };
    expect(preview.accessId).toBeUndefined();
    const accessId = ((await (await list()).json()) as { previews: { accessId: string }[] }).previews[0]!.accessId;
    expect(existsSync(join(deps.config.gamesRoot, '_a', `${hash}.png`))).toBe(false);
    expect(readFileSync(join(previewDirectory(deps, ids.game, preview.buildId), 'a', `${hash}.png`))).toEqual(bytes);
    const host = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: '/missing',
      authorize: async ({ preview }) => !!preview,
      resolvePreview: (game, accessId) => validPreview(deps, game, accessId),
    });
    expect((await host.request(`/g/${ids.game}/${preview.buildId}/index.html`)).status).toBe(404);
    expect((await host.request(`/a/${hash}.png`)).status).toBe(404);
    const url = `/p/${ids.game}/${accessId}`;
    const image = await host.request(`${url}/a/${hash}.png`);
    expect(image.status).toBe(200);
    expect(image.headers.get('cache-control')).toBe('no-store');
    expect(image.headers.get('access-control-allow-origin')).toBe('*');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes);
    const assetManifest = (await (await host.request(`${url}/assets/manifest.json`)).json()) as {
      assets: { hero: { file: Record<string, string> } };
    };
    expect(assetManifest.assets.hero.file['*']).toBe(`../a/${hash}.png`);
    const cachePlan = (await (await host.request(`${url}/assets/cache-plan.json`)).json()) as {
      entries: { url: string }[];
    };
    expect(cachePlan.entries.some((entry) => entry.url === `../a/${hash}.png`)).toBe(true);
    const html = await host.request(`${url}/index.html`);
    expect(html.status).toBe(200);
    expect(await html.text()).toContain('<script src="./__ogm_preview_bootstrap.js"></script>');
    const bootstrap = await host.request(`${url}/__ogm_preview_bootstrap.js`);
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.headers.get('cache-control')).toBe('no-store');
    expect(bootstrap.headers.get('access-control-allow-origin')).toBe('*');
    expect(await bootstrap.text()).toContain("Object.defineProperty(navigator, 'locks'");
    const metadataPath = join(deps.config.gamesRoot, '.previews', ids.game, '12.json');
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(metadataPath, JSON.stringify({ ...metadata, accessExpiresAt: '2000-01-01T00:00:00.000Z' }));
    expect((await host.request(`${url}/index.html`)).status).toBe(404);
    expect((await host.request(`${url}/__ogm_preview_bootstrap.js`)).status).toBe(404);
    const renewed = ((await (await list()).json()) as { previews: { accessId: string }[] }).previews[0]!.accessId;
    expect(renewed).not.toBe(accessId);
    expect((await host.request(`/p/${ids.game}/${renewed}/index.html`)).status).toBe(200);
    expect((await upload()).status).toBe(201);
    expect((await host.request(`/p/${ids.game}/${renewed}/index.html`)).status).toBe(404);
  });
  it('keeps preview upload and daemon routing working after the game is renamed', async () => {
    const { deps, upload } = setup();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: REPO,
        checkoutPath: '/fixture',
        unit: 'fixture',
        envFile: '/fixture',
        port: 12345,
        status: 'running',
        createdAt: '2026-11-13T00:00:00.000Z',
      })
      .run();
    deps.db
      .insert(schema.gameSlugs)
      .values({ slug: 'castle-game', gameId: ids.game, createdAt: '2026-11-13T00:00:00.000Z' })
      .run();
    deps.db.update(schema.games).set({ slug: 'new-name' }).where(eq(schema.games.id, ids.game)).run();
    expect(daemonRowForGame(deps.db, ids.game)?.slug).toBe('castle-game');
    expect((await upload()).status).toBe(201);
  });
});
