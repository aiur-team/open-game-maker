import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { PairJsonSchema } from '@ogm/contracts/devices';
import { exportCompatSchema, exportResponseSchema, type ExportResponse } from '@ogm/contracts/handheld';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ZipReader } from '../../../packages/gm-cli/src/assets-export/zip-read.js';
import { PAIR_FILE, SD_MANIFEST, zipLayout } from '../../../packages/gm-cli/src/handheld/layout.js';
import { packPak } from '../../../packages/gm-cli/src/handheld/pack.js';
import { writeTar } from '../../../packages/gm-cli/src/handheld/tar.js';
import { mintClaimToken } from '../src/devices/pairing.js';
import { gameIdsForUser } from '../src/devices/store.js';
import { assemble } from '../src/exports/assemble.js';
import { playerArchiveName, playerRelease, putPlayerRelease, readRecord } from '../src/exports/store.js';
import { createGmRunner, gmBin, type RightsRunner } from '../src/releases/rights.js';
import {
  asUser,
  demoteToPlayer,
  INTERNAL_TOKEN,
  installUsers,
  makeApp,
  makeDeps,
  seedAccounts,
  type TestUser,
} from './helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'export-owner',
  displayName: 'Export Owner',
  email: 'exports-owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const player: TestUser = {
  kind: 'user',
  userId: 'export-player',
  displayName: 'Export Player',
  email: 'exports-player@example.test',
  platformRole: 'none',
  capability: 'player',
};
const admin: TestUser = {
  kind: 'user',
  userId: 'export-admin',
  displayName: 'Export Admin',
  email: 'exports-admin@example.test',
  platformRole: 'admin',
  capability: 'creator',
};
const gameId = 'g_01JF0000000000000000000000';
const parentGameId = 'g_01JF0000000000000000000001';
const buildId = 'b_01JF0000000000000000000000';
const releaseId = 'rel_01JF0000000000000000000000';
const branchId = 'br_01JF0000000000000000000000';
const snapshotId = 'snap_01JF0000000000000000000000';
const slug = 'portable-pak-fixture';
const sdk = '0.0.0-core.531e049a4b80';
const madeAt = '2026-12-12T00:00:00.000Z';
const api = `/api/v1/games/${gameId}/exports`;
const operatorPath = '/internal/operator/handheld/player';
const bundleFixture = fileURLToPath(
  new URL('../../../packages/gm-cli/test/fixtures/handheld/bundle-mini/', import.meta.url),
);
const runGm = createGmRunner(gmBin);

afterEach(() => vi.useRealTimers());

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function put(root: string, path: string, contents: string | Uint8Array): Promise<void> {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}

async function fixture() {
  const deps = makeDeps();
  deps.config.artifactReleaseGate = true;
  seedAccounts(deps, [owner, player, admin]);
  installUsers(deps, [owner, player, admin]);
  deps.db
    .insert(schema.games)
    .values([
      {
        id: parentGameId,
        ownerId: owner.userId,
        title: 'Parent fixture',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: madeAt,
      },
      {
        id: gameId,
        ownerId: owner.userId,
        title: 'Portable Pak Fixture',
        visibility: 'listed',
        releaseState: 'released',
        repoVisibility: 'private',
        createdAt: madeAt,
        slug,
        githubOwner: 'instance',
        githubRepo: 'games',
        githubPath: `games/${slug}`,
        forkedFromGameId: parentGameId,
        forkedFromReleaseId: 'rel_01JF0000000000000000000001',
      },
    ])
    .run();
  const { app } = await makeApp(deps);
  const post = (
    userId: string | undefined,
    mode: 'personal' | 'shareable',
    target = 'miyoo-mini',
    expectedBuildId?: string,
  ) =>
    app.request(api, {
      method: 'POST',
      headers: { ...(userId ? asUser(userId) : {}), 'content-type': 'application/json' },
      body: JSON.stringify({ target, mode, firmware: 'spruce', expectedBuildId }),
    });
  const compat = (userId: string, target = 'miyoo-mini') =>
    app.request(`${api}/compat?target=${target}`, { headers: asUser(userId) });
  const upload = (version: string, bytes: Buffer, sha = digest(bytes), authenticated = true) =>
    app.request(`${operatorPath}/${version}`, {
      method: 'PUT',
      headers: { ...(authenticated ? { 'x-ogm-internal': INTERNAL_TOKEN } : {}), 'x-ogm-sha256': sha },
      body: bytes,
    });
  return { app, deps, post, compat, upload };
}

function seedRelease(deps: ReturnType<typeof makeDeps>): string {
  const root = join(deps.config.gamesRoot, gameId, buildId);
  deps.db
    .insert(schema.branches)
    .values({
      id: branchId,
      gameId,
      name: 'main',
      gitRef: 'refs/heads/main',
      latestBuildId: buildId,
      status: 'active',
      createdBy: owner.userId,
      createdAt: madeAt,
    })
    .run();
  deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId,
      branchId,
      gitSha: 'a'.repeat(40),
      sdkVersion: sdk,
      saveSchemaVersion: 0,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: root,
      createdAt: madeAt,
    })
    .run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: snapshotId,
      gameId,
      branchId,
      buildId,
      headRev: 0,
      sha256: 'c'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: madeAt,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: releaseId,
      gameId,
      seq: 1,
      version: '1.0.0',
      buildId,
      snapshotId,
      gitTag: 'fixture-v1.0.0',
      kind: 'publish',
      changelogJson: '[]',
      publishedBy: owner.userId,
      publishedAt: madeAt,
    })
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: releaseId }).where(eq(schema.games.id, gameId)).run();
  return root;
}

async function seedMini(root: string): Promise<void> {
  const file = join(root, 'handheld', `${slug}-mini.ogmpak`);
  await mkdir(dirname(file), { recursive: true });
  const { manifest, pakSha256, pakBytes } = await packPak(bundleFixture, file, { slug, sdk });
  await writeFile(`${file}.json`, JSON.stringify({ ...manifest, pakSha256, pakBytes }));
  await put(
    root,
    'assets.lock.json',
    JSON.stringify({ version: 1, family: 'chunky-low-poly', pov: 'iso', assets: [] }),
  );
}

async function playerUpload(root: string, version: string): Promise<Buffer> {
  const directory = join(root, `player-upload-${version}`);
  const files = join(directory, 'package');
  await put(files, 'shell/launch.sh', '#!/bin/sh\nOGM_ROOT=${OGM_ROOT:-/mnt/SDCARD/OGM}\n');
  await put(files, 'shell/config.json', JSON.stringify({ label: 'OGM', icon: 'icon.png', launch: 'launch.sh' }));
  await put(files, 'shell/icon.png', await readFile(join(bundleFixture, 'media/icon.png')));
  await put(files, `runtime/${version}/run.sh`, '#!/bin/sh\n');
  await put(files, `runtime/${version}/manifest.json`, '{}');
  const elfHeader = Buffer.alloc(52);
  elfHeader.writeUInt32BE(0x7f454c46, 0);
  elfHeader[4] = 1;
  elfHeader[5] = 1;
  elfHeader.writeUInt16LE(0x28, 18);
  await put(files, `runtime/${version}/bin/ogmrt`, elfHeader);

  const file = playerArchiveName(version);
  const zipped = join(directory, file);
  await zipLayout(files, zipped);
  const zip = await readFile(zipped);
  const release = {
    v: 1,
    target: 'miyoo-mini',
    version,
    file,
    sha256: digest(zip),
    sizeBytes: zip.length,
    builtAt: madeAt,
    sources: { quickjsNg: '6ec2310', minimp3: 'afb604c' },
  };
  const tar = join(directory, 'upload.tar');
  await writeTar(tar, [
    { path: 'release.json', bytes: Buffer.from(JSON.stringify(release)) },
    { path: file, bytes: zip },
  ]);
  return gzipSync(await readFile(tar));
}

async function expectError(response: Response, status: number, error: string): Promise<void> {
  const body: unknown = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body).toMatchObject({ error });
}

async function exportResponse(response: Response, status: number): Promise<ExportResponse> {
  const body: unknown = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return exportResponseSchema.parse(body);
}

async function archiveReceipt(root: string, response: Response, record: ExportResponse) {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-disposition')).toBe(`attachment; filename="${record.fileName}"`);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect({ size: bytes.length, sha256: digest(bytes) }).toEqual({ size: record.sizeBytes, sha256: record.sha256 });
  const path = join(root, `${record.exportId}.zip`);
  await writeFile(path, bytes);
  const validation = await runGm({
    cwd: root,
    args: ['export', 'handheld', 'validate', '--fw', 'spruce', path, '--json'],
  });
  expect(validation.code, `${validation.stdout}\n${validation.stderr}`).toBe(0);
  expect(JSON.parse(validation.stdout)).toMatchObject({ ok: true });
  const reader = await ZipReader.open(path);
  try {
    expect(reader.entries.map(({ name }) => name)).toContain(SD_MANIFEST);
    const pair = reader.entries.find(({ name }) => name === PAIR_FILE);
    return { bytes, pair: pair ? await text(await reader.stream(pair)) : undefined };
  } finally {
    await reader.close();
  }
}

describe('handheld export API', () => {
  it('checks play access, exact ownership, targets and the published build before assembling an export', async () => {
    const { app, compat, post } = await fixture();
    await expectError(await post(undefined, 'personal'), 401, 'unauthenticated');
    await expectError(await post(player.userId, 'shareable'), 403, 'forbidden');
    await expectError(await post(admin.userId, 'shareable'), 403, 'forbidden');
    await expectError(await post(owner.userId, 'personal', 'steam-deck'), 501, 'target_not_ready');
    await expectError(await compat(owner.userId, 'android-handheld'), 501, 'target_not_ready');
    await expectError(await compat(owner.userId, 'unknown-device'), 400, 'invalid_request');
    await expectError(await post(player.userId, 'personal'), 404, 'no_playable_build');
    expect(
      (
        await app.request(`/api/v1/games/${parentGameId}/exports/compat?target=miyoo-mini`, {
          headers: asUser(player.userId),
        })
      ).status,
    ).toBe(404);
  });

  it('requires publish permission for a shareable export even when the player still owns the game', async () => {
    const { deps, post } = await fixture();
    demoteToPlayer(deps, owner.email);

    await expectError(await post(owner.userId, 'shareable'), 403, 'forbidden');
    await expectError(await post(owner.userId, 'personal'), 404, 'no_playable_build');
  });

  it('rejects a stale checked build before inspecting the current Mini package', async () => {
    const { deps, post } = await fixture();
    seedRelease(deps);

    await expectError(
      await post(player.userId, 'personal', 'miyoo-mini', 'b_01JF0000000000000000000001'),
      409,
      'export_build_changed',
    );
    await expectError(await post(player.userId, 'personal', 'miyoo-mini', buildId), 422, 'not_portable');
  });

  it('reports a released game without a Mini package and refuses invalid Player uploads', async () => {
    const { deps, post, compat, upload } = await fixture();
    seedRelease(deps);
    await expectError(await post(owner.userId, 'personal'), 422, 'not_portable');
    const compatible = await compat(owner.userId);
    expect(compatible.status).toBe(200);
    expect(exportCompatSchema.parse(await compatible.json())).toMatchObject({
      buildId,
      compatible: false,
      checks: [{ key: 'kind', ok: false }],
    });
    const invalid = Buffer.from('test fixture, not a player package');
    await expectError(await upload('0.1.0', invalid, digest(invalid), false), 401, 'unauthenticated');
    await expectError(await upload('0.1.0', invalid, '0'.repeat(64)), 400, 'player_upload_digest_mismatch');
    expect(await playerRelease(deps.config.gamesRoot)).toBeUndefined();
  });

  it('retracts the unclaimed pairing and removes staged artifacts when personal layout is refused', async () => {
    const { deps } = await fixture();
    const gamesRoot = deps.config.gamesRoot;
    await seedMini(seedRelease(deps));
    const playerPackage = await playerUpload(gamesRoot, '0.1.0');
    await putPlayerRelease(gamesRoot, '0.1.0', playerPackage, digest(playerPackage), async ({ cwd }) => {
      await mkdir(join(cwd, 'pkg'));
      return { code: 0, stdout: '{"ok":true}', stderr: '' };
    });
    mintClaimToken(deps, {
      userId: player.userId,
      gameIds: [parentGameId],
      exportId: 'exp_01JF0000000000000000000001',
    });
    const previousPairings = deps.db.select().from(schema.devicePairings).all();
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get()!;
    let personalLayoutAttempted = false;
    const run: RightsRunner = async ({ args }) => {
      if (args[0] === 'check') return { code: 0, stdout: '{"allowed":true,"reasons":[],"blockers":[]}', stderr: '' };
      if (args.includes('--pair')) {
        personalLayoutAttempted = true;
        // The runner may leave partial output in scratch before refusing the request.
        await put(args[args.indexOf('--out') + 1]!, 'partial.txt', 'incomplete');
        return { code: 1, stdout: '{"ok":false}', stderr: '' };
      }
      if (args.includes('--pak')) await put(args[args.indexOf('--out') + 1]!, SD_MANIFEST, '{}');
      return { code: 0, stdout: '{"ok":true}', stderr: '' };
    };

    await expect(
      assemble(deps, game, player.userId, { target: 'miyoo-mini', mode: 'personal', firmware: 'spruce' }, run),
    ).rejects.toMatchObject({ status: 503, code: 'export_layout_unavailable' });
    expect(personalLayoutAttempted).toBe(true);
    expect(deps.db.select().from(schema.devicePairings).all()).toEqual(previousPairings);
    expect(gameIdsForUser(deps.db, player.userId)).toEqual([parentGameId]);
    expect(await readdir(join(gamesRoot, '.exports', 'personal'))).toEqual([]);
    expect(existsSync(join(gamesRoot, '.exports', 'records'))).toBe(false);
  });

  it.skipIf(!existsSync(gmBin))(
    'assembles and validates real shareable and personal exports from a published fork',
    async () => {
      const { app, deps, post, compat, upload } = await fixture();
      const gamesRoot = deps.config.gamesRoot;
      const published = seedRelease(deps);
      await seedMini(published);
      await expectError(await post(owner.userId, 'personal'), 503, 'player_unavailable');

      const playerPackage = await playerUpload(gamesRoot, '0.1.0');
      const installed = await upload('0.1.0', playerPackage);
      expect(installed.status, await installed.clone().text()).toBe(201);
      expect(await installed.json()).toMatchObject({ version: '0.1.0' });
      expect((await upload('0.1.0', playerPackage)).status).toBe(200);
      const allowed = await compat(owner.userId);
      expect(allowed.status, await allowed.clone().text()).toBe(200);
      expect(exportCompatSchema.parse(await allowed.json())).toMatchObject({
        buildId,
        compatible: true,
        canShare: true,
      });

      const shared = await exportResponse(await post(owner.userId, 'shareable'), 201);
      const reused = await exportResponse(await post(owner.userId, 'shareable'), 200);
      expect(reused).toMatchObject({ reused: true, sha256: shared.sha256, sizeBytes: shared.sizeBytes });
      expect(shared).toMatchObject({
        gameId,
        buildId,
        releaseId,
        version: '1.0.0',
        playerVersion: '0.1.0',
        includesPairing: false,
      });
      const first = await exportResponse(await post(player.userId, 'personal'), 201);
      const second = await exportResponse(await post(player.userId, 'personal'), 201);
      expect(first.exportId).not.toBe(second.exportId);
      expect(first.sha256).not.toBe(second.sha256);

      const sharedRecord = await readRecord(gamesRoot, shared.exportId);
      const records = await Promise.all([reused, first, second].map(({ exportId }) => readRecord(gamesRoot, exportId)));
      expect(sharedRecord?.layoutKey).toBeDefined();
      expect(records.map((record) => record?.layoutKey)).toEqual(Array(3).fill(sharedRecord?.layoutKey));
      expect(await readdir(join(gamesRoot, '.exports', 'layouts'))).toEqual([sharedRecord!.layoutKey]);

      const download = (record: ExportResponse, userId: string) => app.request(record.url, { headers: asUser(userId) });
      const sharedBytes = await archiveReceipt(gamesRoot, await download(shared, owner.userId), shared);
      expect(sharedBytes.pair).toBeUndefined();
      const firstBytes = await archiveReceipt(gamesRoot, await download(first, player.userId), first);
      const secondBytes = await archiveReceipt(gamesRoot, await download(second, player.userId), second);
      const firstPair = PairJsonSchema.parse(JSON.parse(firstBytes.pair!));
      const secondPair = PairJsonSchema.parse(JSON.parse(secondBytes.pair!));
      expect(firstPair.account).toBe(player.displayName);
      expect(firstPair.claimToken).not.toBe(secondPair.claimToken);

      const claim = (deviceId: string) =>
        app.request('/api/v1/devices/pair/claim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            claimToken: firstPair.claimToken,
            deviceId,
            publicKey: Buffer.alloc(32, 8).toString('base64url'),
            name: 'Test handheld',
            kind: 'miyoo',
            runtime: '0.1.0',
          }),
        });
      expect((await claim('dev_01JF0000000000000000000000')).status).toBe(200);
      await expectError(await claim('dev_01JF0000000000000000000001'), 409, 'claim_token_used');

      const files = (record: ExportResponse, path: string, userId: string) =>
        app.request(`${api}/${record.exportId}/files/${path}`, { headers: asUser(userId) });
      const pair = await files(first, PAIR_FILE, player.userId);
      expect(pair.status).toBe(200);
      expect(pair.headers.get('cache-control')).toBe('private, no-store');
      expect(await pair.text()).toBe(firstBytes.pair);
      const manifest = await files(first, SD_MANIFEST, player.userId);
      expect(manifest.status).toBe(200);
      expect(await manifest.json()).toMatchObject({
        files: {
          [PAIR_FILE]: { sha256: digest(Buffer.from(firstBytes.pair!)), size: Buffer.byteLength(firstBytes.pair!) },
        },
      });
      await expectError(await files(shared, PAIR_FILE, owner.userId), 404, 'export_file_not_found');
      await expectError(await download(first, owner.userId), 404, 'export_not_found');
      await expectError(
        await app.request(first.url.replace(gameId, parentGameId), { headers: asUser(player.userId) }),
        404,
        'export_not_found',
      );

      const slice = await app.request(first.url, { headers: { ...asUser(player.userId), range: 'bytes=0-99' } });
      expect(slice.status).toBe(206);
      expect(slice.headers.get('content-range')).toBe(`bytes 0-99/${first.sizeBytes}`);
      expect(Buffer.from(await slice.arrayBuffer())).toEqual(firstBytes.bytes.subarray(0, 100));

      const replacement = await upload('0.2.0', await playerUpload(gamesRoot, '0.2.0'));
      expect(replacement.status, await replacement.clone().text()).toBe(201);
      const latest = await exportResponse(await post(owner.userId, 'shareable'), 201);
      expect(latest.playerVersion).toBe('0.2.0');
      expect(latest.sha256).not.toBe(shared.sha256);

      await rm(join(published, 'assets.lock.json'));
      const blocked = await post(owner.userId, 'shareable');
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({
        error: 'export_blocked',
        details: { blockers: [{ kind: 'rights' }] },
      });

      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.parse(first.expiresAt) + 1);
      await expectError(await download(first, player.userId), 410, 'export_expired');
      await expectError(await files(first, PAIR_FILE, player.userId), 410, 'export_expired');
    },
    180_000,
  );
});
