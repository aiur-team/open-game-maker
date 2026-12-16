import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { HttpError } from '../app/errors.js';
import { daemonRowForGame } from '../jobs/daemons.js';

/* Every manifest `gm publish` stages. */
const MANIFESTS = ['assets.lock.json', 'loading-assets.json', 'host-media/assets.lock.json'];

/**
 * Ids in `<dir>`'s asset manifests whose pack forbids redistribution and that may reach the public; none when there
 * is no manifest. A listed game is still sign-in only (allow-listed sign-in, every build served behind a scoped
 * grant), so an entry recorded `audience: private` in a manifest that does not declare `audience: public` stays
 * allowed (#2217; Kevin 2026-12-09: "we aren't shipping the game externally"). Anonymous delivery excludes every
 * no-redistribution entry.
 */
export function restrictedAssets(dir: string, access: 'signed-in' | 'anonymous' = 'signed-in'): string[] {
  return MANIFESTS.flatMap((name) => restrictedIn(dir, name, access));
}

function restrictedIn(dir: string, name: string, access: 'signed-in' | 'anonymous'): string[] {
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

/**
 * A game may lock assets whose pack forbids redistribution only as private-audience entries of a sign-in-only lock
 * (its builds are served only behind login). It cannot be listed while it holds any other: the refusal names each one
 * so the creator can swap them out first.
 * `dirs` are the folders whose assets.lock.json would reach listed players: the game's source and its live build.
 */
export function assertListable(...dirs: Array<string | undefined>): void {
  const restricted = [...new Set(dirs.flatMap((dir) => (dir === undefined ? [] : restrictedAssets(dir))))].sort();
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
  db: Db,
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
    checkout && game.githubPath !== null ? join(checkout, game.githubPath) : undefined,
    live?.artifactPath,
  );
}
