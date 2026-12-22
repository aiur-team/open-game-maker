import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { schema, type Db } from '@ogm/db';
import { and, eq, notExists, sql } from 'drizzle-orm';
import { HttpError } from '../app/errors.js';
import { isImportedGame } from '../external-games/imported.js';
import type { AppDeps } from '../app/types.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { releaseCheckPrefix } from '../releases/release-check-store.js';
import { needsFileGrants } from './file-grants.js';
import { gameResponse, type GameRow } from './games.js';

/* Every manifest `gm publish` stages. */
const GAME_MANIFEST = 'assets.lock.json';
const HOST_MANIFESTS = ['loading-assets.json', 'host-media/assets.lock.json'];

type CatalogueAccess = 'signed-in' | 'anonymous';
type InstanceAudience = AppDeps['config']['instanceAudience'];
type AssetManifest = { audience?: unknown; assets?: unknown };

export function catalogueAssetAccess(audience: InstanceAudience): CatalogueAccess {
  return audience === 'private' ? 'signed-in' : 'anonymous';
}

/** Signed-in delivery can use private entries in a private manifest. Anonymous delivery requires redistribution. */
export function restrictedAssets(dir: string, access: CatalogueAccess): string[] {
  const game = readManifest(dir, GAME_MANIFEST);
  const hostAccess = game?.audience === 'public' ? 'anonymous' : access;
  return [
    ...restrictedIn(game, access),
    ...HOST_MANIFESTS.flatMap((name) => restrictedIn(readManifest(dir, name), hostAccess)),
  ];
}

function readManifest(dir: string, name: string): AssetManifest | null {
  let raw: string;
  try {
    raw = readFileSync(join(dir, name), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(raw) as AssetManifest | null;
  } catch {
    throw new HttpError(409, 'assets_lock_unreadable', `${name} is not valid JSON`);
  }
}

function restrictedIn(manifest: AssetManifest | null, access: CatalogueAccess): string[] {
  const assets = manifest?.assets;
  const publicManifest = manifest?.audience === 'public';
  return (
    Array.isArray(assets)
      ? (assets as Array<{ id?: unknown; rights?: { redistribution?: unknown; audience?: unknown } } | null>)
      : []
  )
    .filter(
      (entry) =>
        entry?.rights?.redistribution === 'none' &&
        (access === 'anonymous' || publicManifest || entry.rights.audience !== 'private'),
    )
    .map((entry) => String(entry?.id));
}

/** The folder that holds a registered game's asset lock: `ogm/` for a standalone overlay game. */
export function lockDir(checkout: string, githubPath: string): string {
  try {
    return githubPath === '' ? (overlayDirectory(checkout) ?? checkout) : join(checkout, githubPath);
  } catch {
    throw new HttpError(409, 'assets_lock_unreadable', 'invalid standalone game layout');
  }
}

/** Checks the source and any live build against the audience they would reach when listed. */
export function assertListable(audience: InstanceAudience, ...dirs: Array<string | undefined>): void {
  const access = catalogueAssetAccess(audience);
  const restricted = [
    ...new Set([...new Set(dirs)].flatMap((dir) => (dir === undefined ? [] : restrictedAssets(dir, access)))),
  ].sort();
  if (restricted.length > 0)
    throw new HttpError(
      409,
      'private_assets_locked',
      `the game holds assets whose pack forbids redistribution: ${restricted.join(', ')}`,
      { assets: restricted },
    );
}

/**
 * {@link assertListable} for a registered game: its build daemon's checkout (or `checkoutPath`, a daemon being
 * registered now) and its published release's build.
 */
export function assertGameListable(
  { db, config }: { db: Db; config: Pick<AppDeps['config'], 'instanceAudience' | 'artifactReleaseGate'> },
  game: {
    id: string;
    githubPath: string | null;
    publishedReleaseId: string | null;
  },
  checkoutPath?: string,
): void {
  if (needsFileGrants(db, game.id))
    throw new HttpError(
      409,
      'private_assets_locked',
      'the host grants this game files that must stay private, or it serves a build that may hold some. Remove those files from the game and its host grant file, run gm publish, then list it',
    );
  const checkout = checkoutPath ?? daemonRowForGame(db, game.id)?.checkoutPath;
  const live = game.publishedReleaseId
    ? db
        .select({ artifactPath: schema.builds.artifactPath })
        .from(schema.releases)
        .innerJoin(schema.builds, eq(schema.builds.id, schema.releases.buildId))
        .where(eq(schema.releases.id, game.publishedReleaseId))
        .get()
    : undefined;
  const legacy = config.artifactReleaseGate
    ? undefined
    : db
        .select({ artifactPath: schema.builds.artifactPath })
        .from(schema.branches)
        .innerJoin(schema.builds, eq(schema.builds.id, schema.branches.latestBuildId))
        .where(
          and(
            eq(schema.branches.gameId, game.id),
            eq(schema.branches.name, 'main'),
            eq(schema.builds.status, 'tested'),
            eq(schema.builds.artifact, 'present'),
            notExists(
              db
                .select({ key: schema.appMeta.key })
                .from(schema.appMeta)
                .where(
                  and(
                    eq(schema.appMeta.key, sql`${releaseCheckPrefix} || ${schema.builds.id}`),
                    eq(schema.appMeta.value, 'failed'),
                  ),
                ),
            ),
          ),
        )
        .get();
  const source = checkout && game.githubPath !== null ? lockDir(checkout, game.githubPath) : undefined;
  assertListable(config.instanceAudience, source, live?.artifactPath, legacy?.artifactPath);
}

/** A game as the library list shows it: its usual response plus whether it was imported (the card's Imported tag). */
export function listedGameResponse(db: Db, game: GameRow) {
  return { ...gameResponse(game, db), imported: isImportedGame(db, game) };
}
