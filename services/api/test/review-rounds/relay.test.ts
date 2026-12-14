import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import { scanPreviewRelay } from '../../src/previews/relay.js';
import { postRound } from '../../src/review-rounds/store.js';
import { answerRound } from '../../src/review-rounds/store.js';
import { dispatchPublishedPrototypeVerdict } from '../../src/review-rounds/publish-verdict.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { blobProxyRoutes } from '../../src/blob-proxy/routes.js';
import { reviewMediaUrl } from '../../src/blobs/review-url.js';
import blobRoutes from '../../src/blobs/routes.js';
import { asUser, installUsers } from '../helpers.js';
import { ids, REPO, world } from '../builds/fixtures.js';

it('serves review media only to a user with current review rights', async () => {
  const { deps, app } = world();
  const ref = await deps.blobStore.put(new TextEncoder().encode('review image'), 'image/png');
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'other-reviewer',
      displayName: 'Other',
      email: 'other@example.test',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  app.route('/api/v1', roundRoutes);
  app.route(
    '/api/v1/blobs',
    blobProxyRoutes(async () => false),
  );
  app.route('/blobs', blobRoutes);
  postRound(deps.db, {
    id: 'review-media',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'e'.repeat(40),
    media: JSON.stringify([{ kind: 'still', ref: ref.hash }]),
    postedAt: '2026-11-20T00:00:00.000Z',
  });
  const path = `/blobs/sha256/${ref.hash.slice(7)}`;
  expect((await app.request(path)).status).toBe(401);
  expect(
    (await app.request(path, { headers: { ...asUser('other-reviewer'), cookie: 'session=test' } })).status,
  ).not.toBe(200);
  const response = await app.request(path, { headers: { ...asUser(ids.user), cookie: 'session=test' } });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('review image');
  const rounds = await app.request(`/api/v1/games/${ids.game}/review-rounds`, {
    headers: { ...asUser(ids.user), cookie: 'session=test' },
  });
  expect(await rounds.json()).toMatchObject({
    rounds: [{ media: [{ id: ref.hash, url: `https://app.example.test${path}` }] }],
  });
  const copied = await deps.blobStore.put(new TextEncoder().encode('copied worker media'), 'image/png');
  const copiedUrl = new URL(await reviewMediaUrl(deps, `game:${ids.game}`, copied.hash));
  expect(copiedUrl.search).toBe('');
  expect(
    (await app.request(copiedUrl.pathname, { headers: { ...asUser(ids.user), cookie: 'session=test' } })).status,
  ).toBe(200);
  expect(
    (await app.request(copiedUrl.pathname, { headers: { ...asUser('other-reviewer'), cookie: 'session=test' } }))
      .status,
  ).not.toBe(200);
});

it('shows a published prototype round in the default review list', async () => {
  const { deps, app } = world();
  deps.reviewPlayGate = () => ({ state: 'pass' });
  app.route('/api/v1', roundRoutes);
  postRound(deps.db, {
    id: 'published-prototype-round',
    gameId: ids.game,
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    round: 1,
    ticket: 'publish',
    sha: 'e'.repeat(40),
    media: JSON.stringify([{ kind: 'build', ref: 'build_published' }]),
    postedAt: '2026-11-20T00:00:00.000Z',
  });

  const response = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
    headers: { ...asUser(ids.user), cookie: 'session=test' },
  });

  expect(response.status).toBe(200);
  /* The link opens the game's editor in the app; a games-origin link throws a home-screen app out to the browser. */
  expect(await response.json()).toMatchObject({
    rounds: [
      expect.objectContaining({
        track: 'prototype-publish',
        playUrl: `https://app.example.test/g/${ids.game}?mode=edit&build=build_published`,
      }),
    ],
  });
});

it('accepts only the granted ticket for a worker review submission', async () => {
  const { deps, app } = world();
  deps.registry.reviewHold = async () => false;
  app.route('/api/v1', roundRoutes);
  const home = mkdtempSync(join(tmpdir(), 'review-relay-'));
  try {
    const workspace = join(home, 'workspace');
    mkdirSync(join(workspace, 'games/castle-game/review/tracks'), { recursive: true });
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', workspace, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args])
        .toString()
        .trim();
    git('init', '-q');
    git('remote', 'add', 'origin', `https://github.com/${REPO}.git`);
    writeFileSync(
      join(workspace, 'games/castle-game/review/tracks/art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '12', template: 'art' }] }),
    );
    writeFileSync(
      join(workspace, 'games/castle-game/review/tracks/sound.json'),
      JSON.stringify({ id: 'sound', category: 'sound', phases: [{ id: 'mock', ticket: '12', template: 'sound' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    const [owner, repo] = REPO.split('/');
    deps.db
      .update(schema.games)
      .set({ githubOwner: owner, githubRepo: repo })
      .where(eq(schema.games.id, ids.game))
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'shared-repo-daemon',
        repo: REPO,
        checkoutPath: workspace,
        unit: 'fixture',
        envFile: '/fixture',
        port: 12345,
        status: 'running',
        createdAt: '2026-01-01T00:00:00Z',
      })
      .run();
    const hook = fileURLToPath(new URL('../../../../scripts/preview/repository-hook.ts', import.meta.url));
    const bin = join(home, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '{"state":"open","labels":[{"name":"game:castle-game"}]}'\n`);
    chmodSync(join(bin, 'gh'), 0o755);
    execFileSync(process.execPath, [hook, 'create'], {
      cwd: workspace,
      env: {
        HOME: home,
        PATH: `${bin}:/usr/bin:/bin`,
        AIUR_HOOK_TICKET_IDENTIFIER: '12',
        THIS_REPOSITORY_URL: `https://github.com/${REPO}.git`,
      },
    });
    const token = (JSON.parse(readFileSync(join(workspace, '.gm/context/preview.json'), 'utf8')) as { token: string })
      .token;
    const dir = join(workspace, '.gm/preview');
    mkdirSync(dir);
    const image = readFileSync(new URL('../build-chat/fixtures/tiny.png', import.meta.url));
    const submission = {
      id: randomUUID(),
      track: 'art',
      phase: 'concept',
      category: 'art',
      ticket: '12',
      sha,
      media: [{ kind: 'still', ref: `sha256:${createHash('sha256').update(image).digest('hex')}` }],
    };
    const send = async (
      ticket: string,
      submitted: unknown = submission,
      media = image,
      extra?: Buffer,
      slug = 'castle-game',
    ) => {
      const id = randomUUID();
      writeFileSync(join(dir, `${id}.0.media`), media);
      if (extra) writeFileSync(join(dir, `${id}.1.media`), extra);
      writeFileSync(
        join(dir, `${id}.json`),
        JSON.stringify({
          state: 'pending',
          kind: 'review',
          token,
          ticket,
          slug,
          sha,
          branch: 'main',
          submission: submitted,
          attachments: [{ index: 0, mime: 'image/png' }, ...(extra ? [{ index: 1, mime: 'image/png' }] : [])],
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      return JSON.parse(readFileSync(join(dir, `${id}.response`), 'utf8')) as { state: string; id?: string };
    };
    expect(await send('12', submission, image, undefined, 'other')).toMatchObject({
      state: 'failed',
      error: 'game_mismatch',
      tokenGame: 'castle-game',
      requestedGame: 'other',
    });
    expect(await send('12', submission, image, undefined, 'Other_Game')).toMatchObject({
      state: 'failed',
      error: 'game_mismatch',
      tokenGame: 'castle-game',
      requestedGame: 'Other_Game',
    });
    expect(await send('12', submission, image, undefined, 'bad\nslug')).toMatchObject({
      state: 'failed',
      error: 'invalid_request',
    });
    expect(deps.lines).toContainEqual({
      event: 'preview_relay_failed',
      reason: 'invalid_request',
      ticket: '12',
      game: 'invalid',
    });
    expect(await send('13')).toMatchObject({ state: 'failed' });
    deps.registry.reviewHold = async () => true;
    expect(await send('12')).toMatchObject({ state: 'failed', error: 'review_ticket_held' });
    deps.registry.reviewHold = async () => false;
    expect(await send('12', { ...submission, ticket: '13' })).toMatchObject({ state: 'failed' });
    expect(await send('12', submission, Buffer.from('tampered'))).toMatchObject({ state: 'failed' });
    const limit = deps.config.blobPutMaxBytes;
    deps.config.blobPutMaxBytes = image.length - 1;
    expect(await send('12')).toMatchObject({ state: 'failed', error: 'review_media_size_invalid' });
    expect(deps.lines).toContainEqual({
      event: 'preview_relay_failed',
      reason: 'review_media_size_invalid',
      ticket: '12',
      game: 'castle-game',
    });
    expect(await deps.blobStore.head(submission.media[0]!.ref as `sha256:${string}`)).toBeNull();
    deps.config.blobPutMaxBytes = limit;
    const collision = Buffer.concat([image, Buffer.from('collision')]);
    const collisionRef = (await deps.blobStore.put(collision, 'video/mp4')).hash;
    const fresh = Buffer.concat([image, Buffer.from('fresh')]);
    const freshRef = `sha256:${createHash('sha256').update(fresh).digest('hex')}` as const;
    expect(
      await send(
        '12',
        {
          ...submission,
          media: [
            { kind: 'still', ref: collisionRef },
            { kind: 'still', ref: freshRef },
          ],
        },
        collision,
        fresh,
      ),
    ).toMatchObject({ state: 'failed', error: 'review_media_invalid' });
    expect(await deps.blobStore.head(freshRef)).toBeNull();
    expect(await send('12')).toMatchObject({ state: 'done', id: submission.id });
    expect(await deps.blobStore.head(submission.media[0]!.ref as `sha256:${string}`)).not.toBeNull();
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(1);
    deps.db
      .insert(schema.builds)
      .values({
        id: ids.build,
        gameId: ids.game,
        branchId: ids.main,
        gitSha: sha,
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'a'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: '/fixture',
        createdAt: '2026-01-01T00:00:00Z',
      })
      .run();
    const published = {
      ...submission,
      id: randomUUID(),
      track: 'prototype-publish',
      phase: 'build',
      category: 'gameplay',
      question: 'Are both starts clear?',
      media: [
        submission.media[0],
        { kind: 'build', ref: ids.build, scenario: 'one' },
        { kind: 'build', ref: ids.build, scenario: 'two' },
      ],
    };
    expect(await send('12', { ...published, sourceTickets: ['12', '13'] })).toMatchObject({
      state: 'failed',
      error: 'invalid_prototype_review',
    });
    expect(await send('12', published)).toMatchObject({ state: 'done', id: published.id });
    deps.registry.reviewHold = async () => true;
    expect(await send('12', published)).toMatchObject({ state: 'done', id: published.id });
    deps.registry.reviewHold = async () => false;
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(2);
    expect(
      deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, published.id)).get()?.sourceTickets,
    ).toBe('["12"]');
    answerRound(deps.db, ids.game, published.id, {
      verdict: 'needs_work',
      notes: 'Fix this',
      source: 'command',
      at: '2026-01-02',
    });
    const delivery = { findMarker: async () => null, rework: vi.fn(async () => {}) };
    const publishedRound = deps.db
      .select()
      .from(schema.reviewRounds)
      .where(eq(schema.reviewRounds.id, published.id))
      .get()!;
    await dispatchPublishedPrototypeVerdict(deps.db, publishedRound, delivery, () => '2026-01-03');
    expect(delivery.rework).toHaveBeenCalledWith(
      '12',
      expect.stringContaining('Fix this'),
      expect.objectContaining({ id: published.id, gameId: ids.game }),
    );
    const bad = Buffer.from('invalid image');
    const badRef = `sha256:${createHash('sha256').update(bad).digest('hex')}` as const;
    expect(
      await send('12', { ...submission, id: randomUUID(), media: [{ kind: 'still', ref: badRef }] }, bad),
    ).toMatchObject({ state: 'failed', error: 'review_media_invalid' });
    expect(await deps.blobStore.head(badRef)).toBeNull();
    const altered = Buffer.concat([image, Buffer.from('different')]);
    const alteredRef = `sha256:${createHash('sha256').update(altered).digest('hex')}` as const;
    expect(await send('12', { ...submission, media: [{ kind: 'still', ref: alteredRef }] }, altered)).toMatchObject({
      state: 'failed',
    });
    expect(await deps.blobStore.head(alteredRef)).toBeNull();
    if (spawnSync('/usr/bin/ffprobe', ['-version'], { stdio: 'ignore' }).status === 0) {
      const wav = Buffer.alloc(44 + 320);
      wav.write('RIFF');
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(8000, 24);
      wav.writeUInt32LE(16000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write('data', 36);
      wav.writeUInt32LE(320, 40);
      const hash = `sha256:${createHash('sha256').update(wav).digest('hex')}`;
      const id = randomUUID();
      writeFileSync(join(dir, `${id}.0.media`), wav);
      writeFileSync(
        join(dir, `${id}.json`),
        JSON.stringify({
          state: 'pending',
          kind: 'review',
          token,
          ticket: '12',
          slug: 'castle-game',
          sha,
          branch: 'main',
          submission: {
            id: randomUUID(),
            track: 'sound',
            phase: 'mock',
            category: 'sound',
            ticket: '12',
            sha,
            media: [{ kind: 'audio', ref: hash }],
          },
          attachments: [{ index: 0, mime: 'audio/wav' }],
        }),
      );
      await scanPreviewRelay(deps, home, async () => true);
      expect(JSON.parse(readFileSync(join(dir, `${id}.response`), 'utf8'))).toMatchObject({ state: 'done' });
      expect(await deps.blobStore.head(hash as `sha256:${string}`)).toMatchObject({ mime: 'audio/wav' });
      expect(deps.db.select().from(schema.reviewRounds).all()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            track: 'sound',
            phase: 'mock',
            effort: 'low',
            media: JSON.stringify([{ kind: 'audio', ref: hash }]),
          }),
        ]),
      );
      const response = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds`, {
        headers: { ...asUser(ids.user), cookie: 'session=test' },
      });
      expect(await response.json()).toMatchObject({
        rounds: expect.arrayContaining([
          expect.objectContaining({
            category: 'sound',
            media: [
              expect.objectContaining({
                kind: 'audio',
                id: expect.any(String),
                url: expect.stringMatching(/^https:\/\/app\.example\.test\/blobs\/sha256\//u),
              }),
            ],
          }),
        ]),
      });
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 60_000);
