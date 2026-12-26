import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { buildDir, markComplete } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { makeDisplayImages } from '../src/builds/display-images.js';
import { ensureMainBranch } from '../src/design/store.js';
import { storeCard } from '../src/games/published-card.js';
import { hashOf } from '../src/invites/tokens.js';
import { makeApp, makeDeps } from './helpers.js';

const NOW = Date.now();
const FUTURE = new Date(NOW + 60 * 60_000).toISOString();
const PAST = new Date(NOW - 60 * 60_000).toISOString();
const CREATED = new Date(NOW - 10_000).toISOString();

async function writeCover(dir: string, color: string) {
  mkdirSync(join(dir, 'media'), { recursive: true });
  await sharp({ create: { width: 1600, height: 900, channels: 3, background: color } })
    .png()
    .toFile(join(dir, 'media', 'thumbnail.png'));
  const images = await makeDisplayImages(dir);
  writeFileSync(join(dir, '.ogm-display.json'), JSON.stringify({ images }));
  await markComplete(dir);
  return images['media/thumbnail.png']!.social!;
}

async function seedGame(
  deps: ReturnType<typeof makeDeps>,
  opts: {
    id: string;
    title: string;
    slug: string;
    visibility: 'listed' | 'private';
    releaseState?: 'released' | 'coming_soon';
    delistedAt?: string | null;
    test?: boolean;
    color?: string;
    buildId?: string;
  },
) {
  const buildId = opts.buildId ?? `b_${opts.id}`;
  const branchId = `br_${opts.id}`;
  const releaseId = `rel_${opts.id}`;
  const snapId = `snap_${opts.id}`;
  const dir = buildDir(deps.config.gamesRoot, opts.id, buildId);
  const social = opts.color ? await writeCover(dir, opts.color) : undefined;
  deps.db
    .insert(schema.games)
    .values({
      id: opts.id,
      ownerId: 'u_owner',
      title: opts.title,
      slug: opts.slug,
      visibility: opts.visibility,
      releaseState: opts.releaseState ?? 'released',
      repoVisibility: 'private',
      publishedReleaseId: releaseId,
      test: opts.test ?? false,
      createdAt: CREATED,
      delistedAt: opts.delistedAt ?? null,
    })
    .run();
  ensureMainBranch(deps.sqlite, opts.id, { id: branchId, now: new Date(CREATED) });
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, branchId)).run();
  deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId: opts.id,
      branchId,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: '0'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: dir,
      createdAt: CREATED,
    })
    .run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: snapId,
      gameId: opts.id,
      buildId,
      branchId,
      headRev: 0,
      sha256: 'b'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: CREATED,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: releaseId,
      gameId: opts.id,
      seq: 1,
      version: '1.0.0',
      kind: 'publish',
      buildId,
      snapshotId: snapId,
      gitTag: `v1.0.0-${opts.id}`,
      changelogJson: '{"summary":"","items":[]}',
      publishedBy: 'u_owner',
      publishedAt: CREATED,
    })
    .run();
  return { buildId, branchId, dir, social };
}

function normalizedHeaders(response: Response): Record<string, string> {
  return Object.fromEntries(
    [...response.headers.entries()]
      .filter(([name]) => name.toLowerCase() !== 'x-request-id')
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

it('returns name and stable 1200x630 JPEG URL for a public released game by id, slug, and retired slug', async () => {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const { branchId } = await seedGame(deps, {
    id: 'g_public',
    title: 'Star Drift',
    slug: 'star-drift',
    visibility: 'listed',
    color: '#1e6091',
  });
  deps.db.insert(schema.gameSlugs).values({ slug: 'old-star-drift', gameId: 'g_public', createdAt: CREATED }).run();

  const byId = await app.request('/api/v1/link-preview/game/g_public');
  expect(byId.status).toBe(200);
  const body = (await byId.json()) as { kind: string; title: string; image: string; imageType: string };
  expect(body.kind).toBe('game');
  expect(body.title).toBe('Star Drift');
  expect(body.imageType).toBe('image/jpeg');
  expect(body.image.startsWith('https://app.example.test/api/v1/link-preview/image/')).toBe(true);

  // Slug and retired slug resolve the same preview.
  expect(await (await app.request('/api/v1/link-preview/play/star-drift')).json()).toEqual(body);
  expect(await (await app.request('/api/v1/link-preview/play/old-star-drift')).json()).toEqual(body);

  // Image URL works without sign-in and serves a 1200x630 JPEG.
  const imageRes = await app.request(new URL(body.image).pathname);
  expect(imageRes.status).toBe(200);
  expect(imageRes.headers.get('content-type')).toBe('image/jpeg');
  const meta = await sharp(Buffer.from(await imageRes.arrayBuffer())).metadata();
  expect([meta.width, meta.height, meta.format]).toEqual([1200, 630, 'jpeg']);

  const publishBuild = async (seq: number, buildId: string, color: string) => {
    const dir = buildDir(deps.config.gamesRoot, 'g_public', buildId);
    await writeCover(dir, color);
    const createdAt = new Date(NOW + seq * 1_000).toISOString();
    const snapId = `snap_g_public_${seq}`;
    const relId = `rel_g_public_${seq}`;
    deps.db
      .insert(schema.builds)
      .values({
        id: buildId,
        gameId: 'g_public',
        branchId,
        gitSha: String(seq).repeat(40).slice(0, 40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: '0'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: dir,
        createdAt,
      })
      .run();
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: snapId,
        gameId: 'g_public',
        buildId,
        branchId,
        headRev: 0,
        sha256: String(seq).repeat(64).slice(0, 64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: relId,
        gameId: 'g_public',
        seq,
        version: `1.${seq}.0`,
        kind: 'publish',
        buildId,
        snapshotId: snapId,
        gitTag: `v1.${seq}.0-g_public`,
        changelogJson: '{"summary":"","items":[]}',
        publishedBy: 'u_owner',
        publishedAt: createdAt,
      })
      .run();
    deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, branchId)).run();
    deps.db.update(schema.games).set({ publishedReleaseId: relId }).where(eq(schema.games.id, 'g_public')).run();
  };

  // Publishing a newer build with the same cover keeps the exact same picture address.
  await publishBuild(2, 'b_g_public_2', '#1e6091');
  const sameCover = (await (await app.request('/api/v1/link-preview/game/g_public')).json()) as { image: string };
  expect(sameCover.image).toBe(body.image);

  // Changing the cover changes the picture address.
  await publishBuild(3, 'b_g_public_3', '#d90429');
  const newCover = (await (await app.request('/api/v1/link-preview/game/g_public')).json()) as { image: string };
  expect(newCover.image).not.toBe(body.image);
});

it('gives byte-for-byte identical answers for private, delisted, test, coming-soon, and unknown games', async () => {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  await seedGame(deps, { id: 'g_priv', title: 'Secret', slug: 'secret', visibility: 'private', color: '#222' });
  await seedGame(deps, {
    id: 'g_delisted',
    title: 'Gone',
    slug: 'gone',
    visibility: 'listed',
    delistedAt: CREATED,
    color: '#333',
  });
  await seedGame(deps, {
    id: 'g_test',
    title: 'QA Test',
    slug: 'qa-test',
    visibility: 'listed',
    test: true,
    color: '#444',
  });
  await seedGame(deps, {
    id: 'g_soon_priv',
    title: 'Soon Private',
    slug: 'soon-priv',
    visibility: 'private',
    releaseState: 'coming_soon',
    color: '#555',
  });
  await seedGame(deps, {
    id: 'g_soon_listed',
    title: 'Soon Listed',
    slug: 'soon-listed',
    visibility: 'listed',
    releaseState: 'coming_soon',
    color: '#666',
  });

  const unknownId = await app.request('/api/v1/link-preview/game/g_does_not_exist');
  const unknownSnapshot = {
    status: unknownId.status,
    body: await unknownId.text(),
    headers: normalizedHeaders(unknownId),
  };
  expect(unknownSnapshot.status).toBe(404);

  for (const id of ['g_priv', 'g_delisted', 'g_test', 'g_soon_priv', 'g_soon_listed']) {
    const res = await app.request(`/api/v1/link-preview/game/${id}`);
    expect({ status: res.status, body: await res.text(), headers: normalizedHeaders(res) }).toEqual(unknownSnapshot);
  }

  const unknownPlay = await app.request('/api/v1/link-preview/play/no-such-slug');
  const unknownPlaySnap = {
    status: unknownPlay.status,
    body: await unknownPlay.text(),
    headers: normalizedHeaders(unknownPlay),
  };
  for (const slug of ['secret', 'gone', 'qa-test', 'soon-priv', 'soon-listed']) {
    const res = await app.request(`/api/v1/link-preview/play/${slug}`);
    expect({ status: res.status, body: await res.text(), headers: normalizedHeaders(res) }).toEqual(unknownPlaySnap);
  }

  // Picture address probes for private vs unknown games return the exact same answer.
  const fakePrivToken = `${Buffer.from(JSON.stringify({ g: 'g_priv', f: `${'a'.repeat(64)}.jpg` })).toString('base64url')}.bad-sig.jpg`;
  const fakeUnknownToken = `${Buffer.from(JSON.stringify({ g: 'g_unknown', f: `${'a'.repeat(64)}.jpg` })).toString('base64url')}.bad-sig.jpg`;
  const privImg = await app.request(`/api/v1/link-preview/image/${fakePrivToken}`);
  const unknownImg = await app.request(`/api/v1/link-preview/image/${fakeUnknownToken}`);
  expect({ status: privImg.status, body: await privImg.text(), headers: normalizedHeaders(privImg) }).toEqual({
    status: unknownImg.status,
    body: await unknownImg.text(),
    headers: normalizedHeaders(unknownImg),
  });
  expect(privImg.status).toBe(404);
});

/* Chance digits in ids, durations and times are not the code: it must stand alone, outside ids and `ms`. */
function logsRoomCode(lines: readonly object[], code: string): boolean {
  const text = JSON.stringify(lines, (key, value: unknown) => (key === 'ms' ? undefined : value));
  const withoutIds = text.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/giu, '');
  return new RegExp(`(?<![0-9a-z])${code}(?![0-9a-z])`, 'iu').test(withoutIds);
}

async function seedInviteFixture() {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const { buildId, branchId } = await seedGame(deps, {
    id: 'g_secret',
    title: 'Vault Quest',
    slug: 'vault-quest',
    visibility: 'private',
    color: '#2a9d8f',
  });
  deps.db
    .insert(schema.rooms)
    .values({
      id: 'room_1',
      gameId: 'g_secret',
      branchId,
      buildId,
      ownerId: 'u_owner',
      maxPlayers: 4,
      initialPhase: 'playing',
      createdAt: CREATED,
    })
    .run();
  const codes = {
    playToken: 'secret-play-token-xyz',
    roomToken: 'secret-room-token-abc',
    roomCode: '48bc29',
    expiredToken: 'expired-token-000',
    revokedToken: 'revoked-token-000',
    usedToken: 'used-token-000',
  };
  deps.db
    .insert(schema.invitations)
    .values([
      {
        id: 'i_play',
        kind: 'play',
        email: 'friend@example.test',
        tokenHash: hashOf(codes.playToken),
        gameId: 'g_secret',
        roomId: null,
        inviterId: 'u_owner',
        expiresAt: FUTURE,
        createdAt: CREATED,
      },
      {
        id: 'i_room',
        kind: 'room',
        email: '',
        tokenHash: hashOf(codes.roomToken),
        roomCode: codes.roomCode,
        gameId: 'g_secret',
        roomId: 'room_1',
        inviterId: 'u_owner',
        expiresAt: FUTURE,
        createdAt: CREATED,
      },
      {
        id: 'i_expired',
        kind: 'play',
        email: 'a@example.test',
        tokenHash: hashOf(codes.expiredToken),
        gameId: 'g_secret',
        roomId: null,
        inviterId: 'u_owner',
        expiresAt: PAST,
        createdAt: CREATED,
      },
      {
        id: 'i_revoked',
        kind: 'play',
        email: 'b@example.test',
        tokenHash: hashOf(codes.revokedToken),
        gameId: 'g_secret',
        roomId: null,
        inviterId: 'u_owner',
        expiresAt: FUTURE,
        revokedAt: CREATED,
        createdAt: CREATED,
      },
      {
        id: 'i_used',
        kind: 'play',
        email: 'c@example.test',
        tokenHash: hashOf(codes.usedToken),
        gameId: 'g_secret',
        roomId: null,
        inviterId: 'u_owner',
        expiresAt: FUTURE,
        acceptedAt: CREATED,
        acceptedBy: 'u_friend',
        createdAt: CREATED,
      },
    ])
    .run();
  return { deps, app, codes };
}

it('reveals a private game only with a valid invitation or room code, without consuming or logging it', async () => {
  const { deps, app, codes } = await seedInviteFixture();
  const beforeInvites = deps.db.select().from(schema.invitations).all();
  const beforeGrants = deps.db.select().from(schema.gameGrants).all();

  // Play invite on /welcome and /join.
  for (const surface of ['welcome', 'join']) {
    const res = await app.request(`/api/v1/link-preview/invite?surface=${surface}`, {
      headers: { 'x-ogm-preview-code': codes.playToken },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ kind: 'play', title: 'Vault Quest', imageType: 'image/jpeg' });
  }

  // Room invite token and room code on /join, however it was typed.
  for (const code of [codes.roomToken, codes.roomCode, '48BC29', '48b-c29']) {
    const res = await app.request('/api/v1/link-preview/invite?surface=join', {
      headers: { 'x-ogm-preview-code': code },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = (await res.json()) as { kind: string; title: string; image: string };
    expect(json.kind).toBe('room');
    expect(json.title).toBe('Vault Quest');
    expect((await app.request(new URL(json.image).pathname)).status).toBe(200);
  }

  // Room code does not open /welcome; invalid, expired, revoked, and used codes return 404.
  expect(
    (
      await app.request('/api/v1/link-preview/invite?surface=welcome', {
        headers: { 'x-ogm-preview-code': codes.roomToken },
      })
    ).status,
  ).toBe(404);
  for (const bad of ['bogus-code', codes.expiredToken, codes.revokedToken, codes.usedToken]) {
    expect(
      (
        await app.request('/api/v1/link-preview/invite?surface=join', {
          headers: { 'x-ogm-preview-code': bad },
        })
      ).status,
    ).toBe(404);
  }

  // Checking codes changed nothing in the DB and logged none of the secrets.
  expect(deps.db.select().from(schema.invitations).all()).toEqual(beforeInvites);
  expect(deps.db.select().from(schema.gameGrants).all()).toEqual(beforeGrants);
  const { roomCode, ...tokens } = codes;
  for (const secret of Object.values(tokens)) expect(JSON.stringify(deps.lines)).not.toContain(secret);
  expect(logsRoomCode(deps.lines, roomCode)).toBe(false);
});

it('finds a logged room code, but not its digits inside an id or a duration', () => {
  for (const line of [{ code: 4829 }, { path: '/join/4829' }, { url: '/join?code=4829&x=1' }])
    expect(logsRoomCode([line], '4829'), JSON.stringify(line)).toBe(true);
  const chance = { requestId: '206a5794-f5f3-4639-9a4d-4829e37699bd', ms: 4829, at: 1748290000, dir: '/tmp/a4829z' };
  expect(logsRoomCode([chance], '4829')).toBe(false);
});

it('uses the games Worker card URL in prod mode without reading local build files', async () => {
  const deps = makeDeps();
  deps.config.playTokenSecret = 'p'.repeat(32);
  Object.assign(deps.config, { commitInternalUrl: undefined, commitServiceToken: undefined });
  const app = createApp(deps);
  await scanRoutes(app, { deps, role: 'prod' });

  const hash = 'f'.repeat(64);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_prod',
      ownerId: 'u_owner',
      title: 'Prod Racer',
      slug: 'prod-racer',
      visibility: 'listed',
      releaseState: 'released',
      repoVisibility: 'private',
      createdAt: CREATED,
    })
    .run();
  storeCard(deps.db, 'g_prod', {
    buildId: 'b_1',
    source: 's'.repeat(64),
    media: JSON.stringify({ socialImageUrl: `card/${hash}.jpg` }),
  });

  const res = await app.request('/api/v1/link-preview/game/g_prod');
  expect(res.status).toBe(200);
  const body = (await res.json()) as { kind: string; title: string; image: string; imageType: string };
  expect(body.title).toBe('Prod Racer');
  expect(body.imageType).toBe('image/jpeg');
  expect(body.image).toMatch(new RegExp(`^https://games\\.example\\.test/card/${hash}\\.jpg\\?t=`, 'u'));
});

it('shows no room by its code after a hundred wrong ones in an hour, wherever they come from', async () => {
  const { app, codes } = await seedInviteFixture();
  const ask = async (code: string, address: string) => {
    const headers = { 'x-ogm-preview-code': code, 'x-forwarded-for': address };
    return (await app.request('/api/v1/link-preview/invite?surface=join', { headers })).status;
  };
  for (let guess = 0; guess < 99; guess += 1) expect(await ask('00bb00', `198.51.100.${guess}`)).toBe(404);
  expect(await ask(codes.roomCode, '203.0.113.9')).toBe(200);
  expect(await ask('00bb00', '198.51.100.99')).toBe(404);
  expect(await ask(codes.roomCode, '203.0.113.9')).toBe(404);
  // The long link of a room is nobody's guess.
  expect(await ask(codes.roomToken, '203.0.113.9')).toBe(200);
});
