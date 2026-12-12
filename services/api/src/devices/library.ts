import { createHash } from 'node:crypto';

import type { DeviceKind } from '@ogm/contracts/devices';
import { handheldLibraryGameSchema, handheldLibrarySchema, type HandheldLibrary } from '@ogm/contracts/handheld';
import type { ExportTarget } from '@ogm/contracts/input-profile';
import { schema } from '@ogm/db';
import { buildDir, isServableId } from '@ogm/games-host/layout';
import { and, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { checkExportRights, miniBundle, publishedExport, type PublishedExport } from '../exports/artifact.js';
import { playerRelease } from '../exports/store.js';
import { actorForDevice, deviceDisplayName, findPlayableGame, gameIdsForUser, type DeviceRow } from './store.js';

const MAX_LIBRARY_GAMES = 200;

export function targetForKind(kind: DeviceKind): ExportTarget {
  if (kind === 'miyoo') return 'miyoo-mini';
  if (kind === 'steamdeck') return 'steam-deck';
  // The pairing protocol has one generic kind. Its empty catalog uses the generic Linux target.
  return 'linux-handheld';
}

function fileUrl(deps: AppDeps, file: string): string {
  return new URL(`/api/v1/devices/me/files/${file}`, deps.config.publicOrigin).href;
}

function deviceActor(deps: AppDeps, device: DeviceRow) {
  return actorForDevice(deps.db, {
    kind: 'device',
    deviceId: device.id,
    userId: device.userId,
  });
}

export async function libraryGamesForDevice(
  deps: AppDeps,
  device: DeviceRow,
  requested?: ReadonlySet<string>,
): Promise<HandheldLibrary['games']> {
  if (targetForKind(device.kind) !== 'miyoo-mini' || requested?.size === 0) return [];
  const actor = deviceActor(deps, device);
  const games: HandheldLibrary['games'] = [];
  const seenSlugs = new Set<string>();
  // Membership is already unique and ordered by game ID, making the JSON validator stable across requests.
  for (const gameId of gameIdsForUser(deps.db, device.userId)) {
    if (requested && !requested.has(gameId)) continue;
    const game = findPlayableGame(deps.db, actor, gameId);
    if (!game || game.delistedAt !== null) continue;
    let build: PublishedExport;
    try {
      build = publishedExport(deps, game);
    } catch (error) {
      if (error instanceof HttpError && error.code === 'no_playable_build') continue;
      throw error;
    }
    const pak = await miniBundle(build.root, game.slug);
    if (!pak || seenSlugs.has(pak.manifest.slug)) continue;
    const entry = handheldLibraryGameSchema.safeParse({
      gameId,
      buildId: build.buildId,
      slug: pak.manifest.slug,
      title: pak.manifest.title,
      kind: pak.manifest.kind,
      ...build.release,
      url: fileUrl(deps, `games/${gameId}/${build.buildId}`),
      sha256: pak.sha256,
      sizeBytes: pak.bytes,
    });
    if (!entry.success) continue;
    if ((await checkExportRights(build, 'personal')).length) continue;
    games.push(entry.data);
    seenSlugs.add(pak.manifest.slug);
    if (games.length === MAX_LIBRARY_GAMES) break;
  }
  return games;
}

export async function buildLibrary(deps: AppDeps, device: DeviceRow): Promise<HandheldLibrary> {
  const target = targetForKind(device.kind);
  const player = target === 'miyoo-mini' ? await playerRelease(deps.config.gamesRoot) : undefined;
  const nameLimit = handheldLibrarySchema.shape.device.shape.name.maxLength ?? undefined;
  return {
    v: 1,
    generatedAt: new Date().toISOString(),
    target,
    device: { deviceId: device.id, name: device.name.slice(0, nameLimit) },
    account: { displayName: deviceDisplayName(deps.db, device.userId) },
    runtime: player
      ? {
          version: player.release.version,
          url: fileUrl(deps, `runtime/${player.release.version}`),
          sha256: player.release.sha256,
          sizeBytes: player.release.sizeBytes,
        }
      : null,
    games: await libraryGamesForDevice(deps, device),
    checkAfterSec: 21_600,
  };
}

export function libraryETag(library: HandheldLibrary): string {
  // The generated timestamp can change while all library entries remain equivalent.
  const representation = JSON.stringify({ ...library, generatedAt: undefined });
  return `W/"${createHash('sha256').update(representation).digest('hex')}"`;
}

/** A present, previously playable build may finish a download after it has been superseded. */
export async function libraryPak(deps: AppDeps, device: DeviceRow, gameId: string, buildId: string) {
  if (
    targetForKind(device.kind) !== 'miyoo-mini' ||
    !isServableId(gameId) ||
    !isServableId(buildId) ||
    !gameIdsForUser(deps.db, device.userId).includes(gameId)
  )
    return undefined;

  const game = findPlayableGame(deps.db, deviceActor(deps, device), gameId);
  if (!game || game.delistedAt !== null) return undefined;
  const current = currentPublishedBuild(deps, gameId);
  if (!current) return undefined;
  if (current !== buildId && !canFinishHistoricalDownload(deps, gameId, buildId)) return undefined;
  const root = buildDir(deps.config.gamesRoot, gameId, buildId);
  const pak = await miniBundle(root, game.slug);
  if (!pak || (await checkExportRights({ root }, 'personal')).length) return undefined;
  return pak;
}

function canFinishHistoricalDownload(deps: AppDeps, gameId: string, buildId: string): boolean {
  const { builds, branches, releases, overrideSnapshots } = schema;
  const build = deps.db
    .select({ branchId: builds.branchId })
    .from(builds)
    .where(
      and(
        eq(builds.id, buildId),
        eq(builds.gameId, gameId),
        eq(builds.status, 'tested'),
        eq(builds.artifact, 'present'),
      ),
    )
    .get();
  if (!build) return false;
  if (!deps.config.artifactReleaseGate) {
    return Boolean(
      deps.db
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.id, build.branchId), eq(branches.gameId, gameId), eq(branches.name, 'main')))
        .get(),
    );
  }
  return Boolean(
    deps.db
      .select({ id: releases.id })
      .from(releases)
      .innerJoin(
        overrideSnapshots,
        and(
          eq(overrideSnapshots.id, releases.snapshotId),
          eq(overrideSnapshots.gameId, gameId),
          eq(overrideSnapshots.buildId, buildId),
        ),
      )
      .where(and(eq(releases.gameId, gameId), eq(releases.buildId, buildId)))
      .get(),
  );
}
