import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { lockEntrySchema, type LockEntry } from '@ogm/contracts/assets';
import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';
import { z } from 'zod';

/** A host-trusted grant, derived independently of the game-controlled lock. */
export type PublishBlobGrant = { license: string; rights: LockEntry['rights'] };

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
/** `basis` is the host's own note of why it may allow the file. It ends here: no check, refusal or build gets it. */
const fileGrantSchema = z
  .strictObject({
    path: z.string().min(1),
    sha256: sha256Schema,
    allow: z.enum(['private-rights', 'street-address', 'library-copy']),
    basis: z.string().trim().min(1),
  })
  .transform(({ path, sha256, allow }) => ({ path, sha256, allow }));

/** Lets one exact file of a private game past one kind of refusal in the publish checks (#3660). */
export type HostFileGrant = z.infer<typeof fileGrantSchema>;

const documentSchema = z.strictObject({
  version: z.literal(1),
  gameId: z.string(),
  slug: z.string(),
  repo: z.string(),
  blobs: z
    .array(
      z.strictObject({
        sha256: sha256Schema,
        license: z.string().min(1),
        rights: lockEntrySchema.shape.rights,
      }),
    )
    .max(10_000),
  files: fileGrantSchema.array().max(10_000).optional(),
});

type GrantDocument = z.infer<typeof documentSchema>;
type StandaloneGame = { gameId: string; slug: string; repo: { owner: string; name: string } };
type GameAudience = {
  listed: boolean;
  instanceAudience: 'public' | 'private';
  repoVisibility: 'public' | 'private';
};

/** The host's grants are unusable. That is a fault to repair and retry, never a verdict on a game. */
export class HostGrantError extends Error {
  override name = 'HostGrantError';
}

const grantsRoot = (home: string) => join(home, '.config/ogm/blob-grants');
const grantFolder = (repository: string) => createHash('sha256').update(repository).digest('hex');

/** Read one JSON file that only the host's own account can change. Null when it does not exist. */
function readHostFile(path: string): unknown {
  if (!lstatSync(path, { throwIfNoEntry: false })) return null;
  const dir = dirname(path);
  for (const item of [dirname(dir), dir]) {
    const stat = lstatSync(item);
    if (
      !stat.isDirectory() ||
      realpathSync(item) !== resolve(item) ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0
    )
      throw new Error('standalone grant directories must be private and owned by the host');
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o7777) !== 0o600 ||
      stat.size > 1_000_000
    )
      throw new Error('standalone grant file must be host-owned with mode 0600');
    try {
      return JSON.parse(readFileSync(fd, 'utf8'));
    } catch {
      throw new Error('invalid standalone grant file');
    }
  } finally {
    closeSync(fd);
  }
}

/** Never grants from the game repository itself. */
function readDocument(path: string): GrantDocument | null {
  const raw = readHostFile(path);
  if (raw === null) return null;
  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) throw new Error('invalid standalone grant file');
  return parsed.data;
}

const reviewedSchema = z.strictObject({
  version: z.literal(1),
  gameId: z.string(),
  files: z
    .strictObject({ path: z.string().min(1), sha256: sha256Schema, basis: z.string().trim().min(1) })
    .array()
    .max(10_000),
});
export type ReviewedFile = Pick<z.infer<typeof reviewedSchema>['files'][number], 'path' | 'sha256'>;

/**
 * The old files of one game that somebody who runs this host has looked at: what the check of a game's history reports
 * in exactly these bytes may go along with a copy (#4912). It is not a grant: it lets nothing into a release.
 */
export function reviewedHistory(home: string, gameId: string): ReviewedFile[] {
  if (!/^[a-zA-Z0-9_-]+$/u.test(gameId)) return [];
  try {
    const raw = readHostFile(join(home, '.config/ogm/reviewed-history', `${gameId}.json`));
    if (raw === null) return [];
    const parsed = reviewedSchema.safeParse(raw);
    if (!parsed.success || parsed.data.gameId !== gameId) throw new Error('invalid list of reviewed files');
    return parsed.data.files;
  } catch (error) {
    // A failed file operation names the host's own path in its message (#3732).
    throw new HostGrantError(
      error instanceof Error && !('code' in error) ? error.message : 'the list of reviewed files is unavailable',
    );
  }
}

const repositoryName = ({ repo }: StandaloneGame) => `${repo.owner}/${repo.name}`.toLowerCase();

const validIdentity = (game: StandaloneGame) =>
  /^[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+$/u.test(repositoryName(game)) &&
  /^[a-zA-Z0-9_-]+$/u.test(game.gameId) &&
  /^[a-z0-9-]+$/u.test(game.slug);

function gameDocument(home: string, game: StandaloneGame): GrantDocument | null {
  const repository = repositoryName(game);
  try {
    if (!validIdentity(game)) throw new Error('invalid standalone grant identity');
    const data = readDocument(join(grantsRoot(home), grantFolder(repository), `${game.gameId}.json`));
    if (data && (data.gameId !== game.gameId || data.slug !== game.slug || data.repo !== repository))
      throw new Error('standalone grant identity does not match the registered game');
    return data;
  } catch (error) {
    // A failed file operation names the host's own path in its message (#3732).
    const known = error instanceof Error && !('code' in error);
    throw new HostGrantError(known ? error.message : 'host grants are unavailable');
  }
}

export async function standaloneBlobGrants(home: string, game: StandaloneGame): Promise<Map<string, PublishBlobGrant>> {
  const grants = new Map<string, PublishBlobGrant>();
  for (const { sha256, license, rights } of gameDocument(home, game)?.blobs ?? []) {
    if (grants.has(sha256)) throw new Error('duplicate standalone blob grant');
    grants.set(sha256, { license, rights });
  }
  return grants;
}

/**
 * The files the host lets one private game ship; undefined when the host lists none for it, or unless the game, its
 * repository and the instance are all private. Every check reads the file again, so a revoked grant counts at once.
 */
export function hostFileGrants(home: string, game: StandaloneGame & GameAudience): HostFileGrant[] | undefined {
  if (game.listed !== false || game.instanceAudience !== 'private' || game.repoVisibility !== 'private')
    return undefined;
  return gameDocument(home, game)?.files;
}

/** Whether the host lets a game ship exactly these bytes at exactly this path. */
export function grantsFile(
  grants: readonly HostFileGrant[] | undefined,
  allow: HostFileGrant['allow'],
  { path, sha256 }: { path: string; sha256?: string | undefined },
): boolean {
  return !!grants?.some((grant) => grant.allow === allow && grant.path === path && grant.sha256 === sha256);
}

/** Ends a refusal that a file grant could lift. It names the kind of grant, never what the file holds. */
export const noFileGrant = (allow: HostFileGrant['allow']): string =>
  `; no ${allow} host grant${allow === 'library-copy' ? ' for a file the library offers for free' : ''}`;

/** Granted inputs may be staged only from the registered checkout, with the host registry isolated. */
export async function standalonePublishGrants(
  home: string,
  game: StandaloneGame & GameAudience & { checkout: string },
  env: { OGM_DATA_DIR?: string | undefined },
  checkout: string,
  origin: () => string,
): Promise<{ blobs: Map<string, PublishBlobGrant>; files?: HostFileGrant[] }> {
  const files = hostFileGrants(home, game);
  const grants = { blobs: await standaloneBlobGrants(home, game), ...(files ? { files } : {}) };
  if (!grants.blobs.size && !files?.length) return grants;
  if (!env.OGM_DATA_DIR) throw new Error('standalone grants require the host game registry');
  try {
    if (
      !game.checkout ||
      realpathSync(game.checkout) !== realpathSync(checkout) ||
      githubCheckoutRepository(origin()) !== `${game.repo.owner}/${game.repo.name}`.toLowerCase()
    )
      throw new Error();
  } catch {
    throw new Error('standalone grants require the registered checkout and repository origin');
  }
  return grants;
}

/** The API keeps this `app_meta` key plus the game id for good: deleting a grant file never erases that it existed. */
export const FILE_GRANT_KEY = 'host-file-grants:';

/** A game as the host's registry holds it. */
export type RegisteredGame = { gameId: string; slug: string | null; owner: string | null; name: string | null };
/** `recorded` is 1 once the game ever had file grants; `served` lists the release metadata of the builds it serves. */
export type GrantedGame = RegisteredGame & { recorded: number; served: string };

/** The API and exports share this query; each adds the WHERE that picks its games. */
export const GRANTED_GAMES_SQL = `
  SELECT g.id AS gameId, g.slug, g.github_owner AS owner, g.github_repo AS name,
    EXISTS (SELECT 1 FROM app_meta m WHERE m.key = '${FILE_GRANT_KEY}' || g.id) AS recorded,
    (SELECT json_group_array(b.release_notes_json) FROM builds b WHERE b.id IN (
      SELECT r.build_id FROM releases r WHERE r.id = g.published_release_id
      UNION SELECT n.latest_build_id FROM branches n WHERE n.game_id = g.id AND n.name = 'main'
    )) AS served
  FROM games g`;

/** Whether the host's grant file lists files of this game now. One it cannot read counts as yes. */
export function hasFileGrants(home: string, { gameId, slug, owner, name }: RegisteredGame): boolean {
  if (!slug || !owner || !name) return false;
  const game = { gameId, slug, repo: { owner, name } };
  if (!validIdentity(game)) return false;
  try {
    return !!gameDocument(home, game)?.files?.length;
  } catch {
    return true;
  }
}

/** Whether the host grants files to any game of this repository, or without one to any game at all. */
export function anyFileGrants(home: string, repository?: string): boolean {
  const root = repository ? join(grantsRoot(home), grantFolder(repository)) : grantsRoot(home);
  try {
    if (!lstatSync(root, { throwIfNoEntry: false })) return false;
    const folders = repository ? [root] : readdirSync(root).map((folder) => join(root, folder));
    return folders.some((folder) =>
      readdirSync(folder).some((file) => !!readDocument(join(folder, file))?.files?.length),
    );
  } catch {
    // One entry that cannot be read may hide the grants in the others.
    return true;
  }
}

/** Whether a build may hold granted files: `gm publish` records `false` when it used none, anything else proves nothing. */
export function mayUseFileGrants(releaseNotes: string | null | undefined): boolean {
  try {
    return (JSON.parse(releaseNotes ?? '') as { hostFileGrants?: unknown } | null)?.hostFileGrants !== false;
  } catch {
    return true;
  }
}

/** Listing or exporting a game waits until it has no file grants and serves no build that may hold granted files. */
export function reliesOnFileGrants(home: string, game: GrantedGame): boolean {
  if (hasFileGrants(home, game)) return true;
  return !!game.recorded && (JSON.parse(game.served) as (string | null)[]).some(mayUseFileGrants);
}
