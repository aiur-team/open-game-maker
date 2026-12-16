import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { daemonRowForGame } from '../jobs/daemons.js';

/* Every manifest `gm publish` stages. */
const MANIFESTS = ['assets.lock.json', 'loading-assets.json', 'host-media/assets.lock.json'];

type CatalogueAccess = 'signed-in' | 'anonymous';
type InstanceAudience = AppDeps['config']['instanceAudience'];

export function catalogueAssetAccess(audience: InstanceAudience): CatalogueAccess {
  return audience === 'private' ? 'signed-in' : 'anonymous';
}

/** Signed-in delivery can use private entries in a private manifest. Anonymous delivery requires redistribution. */
export function restrictedAssets(dir: string, access: CatalogueAccess): string[] {
  return MANIFESTS.flatMap((name) => restrictedIn(dir, name, access));
}

function restrictedIn(dir: string, name: string, access: CatalogueAccess): string[] {
  let raw: string;
  try {
    raw = readFileSync(join(dir, name), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let manifest: { audience?: unknown; assets?: unknown } | null;
  try {
    manifest = JSON.parse(raw) as { audience?: unknown; assets?: unknown } | null;
  } catch {
    throw new HttpError(409, 'assets_lock_unreadable', `${name} is not valid JSON`);
  }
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

/** Checks the source and any live build against the audience they would reach when listed. */
export function assertListable(audience: InstanceAudience, ...dirs: Array<string | undefined>): void {
  const access = catalogueAssetAccess(audience);
  const restricted = [
    ...new Set(dirs.flatMap((dir) => (dir === undefined ? [] : restrictedAssets(dir, access)))),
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
  { db, config }: { db: Db; config: Pick<AppDeps['config'], 'instanceAudience'> },
  game: {
    id: string;
    githubPath: string | null;
    publishedReleaseId: string | null;
  },
  checkoutPath?: string,
): void {
  const checkout = checkoutPath ?? daemonRowForGame(db, game.id)?.checkoutPath;
  const live = game.publishedReleaseId
    ? db
        .select({ artifactPath: schema.builds.artifactPath })
        .from(schema.releases)
        .innerJoin(schema.builds, eq(schema.builds.id, schema.releases.buildId))
        .where(eq(schema.releases.id, game.publishedReleaseId))
        .get()
    : undefined;
  assertListable(
    config.instanceAudience,
    checkout && game.githubPath !== null ? join(checkout, game.githubPath) : undefined,
    live?.artifactPath,
  );
}
