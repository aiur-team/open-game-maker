import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DeviceKind } from '@ogm/contracts/devices';
import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import { ZipWriter } from '../../../packages/gm-cli/src/assets-export/zip-write.js';
import { packPak } from '../../../packages/gm-cli/src/handheld/pack.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { claimDevice, mintClaimToken } from '../src/devices/pairing.js';
import { playerArchiveName, playerReleasesRoot } from '../src/exports/store.js';
import { installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

export const owner: TestUser = {
  kind: 'user',
  userId: 'library-owner',
  displayName: 'Library Owner',
  email: 'library-owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
export const other: TestUser = {
  kind: 'user',
  userId: 'library-other',
  displayName: 'Library Other',
  email: 'library-other@example.test',
  platformRole: 'none',
  capability: 'player',
};
export const basePath = '/api/v1/devices/me';
export const fixtureId = (prefix: string, serial: number) => `${prefix}_${String(serial).padStart(26, '0')}`;
export const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const sdk = '0.0.0-core.531e049a4b80';
const madeAt = '2026-12-12T00:00:00.000Z';
const bundleFixture = fileURLToPath(
  new URL('../../../packages/gm-cli/test/fixtures/handheld/bundle-mini/', import.meta.url),
);

export async function makeLibraryFixture({
  releaseGate = true,
  publicOrigin,
}: {
  releaseGate?: boolean;
  publicOrigin?: string;
} = {}) {
  const deps = makeDeps();
  deps.config.artifactReleaseGate = releaseGate;
  if (publicOrigin) deps.config.publicOrigin = publicOrigin;
  seedAccounts(deps, [owner, other]);
  installUsers(deps, [owner, other]);
  const { app } = await makeApp(deps);

  function game(serial: number, user = owner) {
    const gameId = fixtureId('g', serial);
    const slug = `library-fixture-${serial}`;
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: user.userId,
        title: `Library fixture ${serial}`,
        slug,
        visibility: 'listed',
        releaseState: 'released',
        repoVisibility: 'private',
        createdAt: madeAt,
      })
      .run();
    return { gameId, slug, serial, user };
  }

  async function build(
    sourceGame: ReturnType<typeof game>,
    serial: number,
    {
      sequence,
      packed = true,
      branch = 'main',
      resumeFixture = false,
    }: { sequence?: number; packed?: boolean; branch?: string; resumeFixture?: boolean } = {},
  ) {
    const { gameId, slug, user } = sourceGame;
    const branchId = fixtureId('br', sourceGame.serial * 100 + (branch === 'main' ? 0 : 1));
    const buildId = fixtureId('b', serial);
    const root = buildDir(deps.config.gamesRoot, gameId, buildId);
    deps.db
      .insert(schema.branches)
      .values({
        id: branchId,
        gameId,
        name: branch,
        gitRef: `refs/heads/${branch}`,
        status: 'active',
        createdBy: user.userId,
        createdAt: madeAt,
      })
      .onConflictDoNothing()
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
    deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, branchId)).run();
    if (sequence !== undefined) {
      const snapshotId = fixtureId('snap', serial);
      const releaseId = fixtureId('rel', serial);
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
          seq: sequence,
          version: `${sequence}.0.0`,
          buildId,
          snapshotId,
          gitTag: `${slug}-fixture-v${sequence}.0.0`,
          kind: 'publish',
          changelogJson: '[]',
          publishedBy: user.userId,
          publishedAt: madeAt,
        })
        .run();
      deps.db.update(schema.games).set({ publishedReleaseId: releaseId }).where(eq(schema.games.id, gameId)).run();
    }

    const path = join(root, 'handheld', `${slug}-mini.ogmpak`);
    if (!packed) return { root, path, buildId, gameId };
    await mkdir(dirname(path), { recursive: true });
    let bundle = bundleFixture;
    if (resumeFixture) {
      bundle = join(testTempDir('ogm-library-resume-bundle-'), 'bundle');
      await cp(bundleFixture, bundle, { recursive: true });
      await writeFile(join(bundle, 'game', 'resume.bin'), Buffer.alloc(1_000_000, 0x41));
    }
    const { manifest, pakSha256, pakBytes } = await packPak(bundle, path, { slug, sdk });
    await writeFile(`${path}.json`, JSON.stringify({ ...manifest, pakSha256, pakBytes }));
    await writeFile(
      join(root, 'assets.lock.json'),
      JSON.stringify({ version: 1, family: 'chunky-low-poly', pov: 'iso', assets: [] }),
    );
    return { root, path, buildId, gameId, sha256: pakSha256, bytes: pakBytes };
  }

  function mint(gameIds: string[], user = owner) {
    return mintClaimToken(deps, { userId: user.userId, gameIds }).claimToken;
  }

  function pair(gameIds: string[], kind: DeviceKind = 'miyoo', serial = 1, user = owner, name = 'Fixture handheld') {
    return claimDevice(deps, {
      claimToken: mint(gameIds, user),
      deviceId: fixtureId('dev', serial),
      publicKey: Buffer.alloc(32, serial).toString('base64url'),
      name,
      kind,
      runtime: '0.3.0',
    });
  }

  async function player(version: string) {
    const dir = join(playerReleasesRoot(deps.config.gamesRoot), version);
    await mkdir(join(dir, 'pkg'), { recursive: true });
    const file = playerArchiveName(version);
    const path = join(dir, file);
    const zip = await ZipWriter.create(path);
    await zip.addBuffer('version.txt', Buffer.from(version));
    await zip.close();
    const bytes = await readFile(path);
    const sha256 = digest(bytes);
    await writeFile(
      join(dir, 'release.json'),
      JSON.stringify({
        v: 1,
        target: 'miyoo-mini',
        version,
        file,
        sha256,
        sizeBytes: bytes.length,
        builtAt: madeAt,
        sources: { quickjsNg: 'a'.repeat(7), minimp3: 'b'.repeat(7) },
      }),
    );
    return { path, bytes, sha256 };
  }

  return { app, deps, game, build, mint, pair, player };
}
