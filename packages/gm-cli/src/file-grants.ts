import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { freeLibraryHashes } from '@ogm/asset-cards';
import { grantsFile, hostFileGrants, standalonePublishGrants, type HostFileGrant } from '@ogm/asset-cards/host-grants';
import { holdsStreetAddress } from '@ogm/commit/local-boundary';
import type { AssetsLock } from '@ogm/contracts';

import { CommandError } from './command.js';
import { sha256File } from './lock.js';
import type { ReleaseGit } from './publish-history.js';

function mayNeedStreetGrant(source: string, path: string): boolean {
  const file = join(source, path);
  if (!lstatSync(file).isFile()) return false;
  const bytes = readFileSync(file);
  if (bytes.includes(0)) return false;
  return holdsStreetAddress({
    path,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    text: bytes.toString('utf8'),
  });
}

/** What the host grants a standalone game for this publish; nothing for a game in a shared repository. */
export async function publishGrants(standalone: boolean, ...host: Parameters<typeof standalonePublishGrants>) {
  if (!standalone) return { record: () => ({}) };
  const { blobs, files } = await standalonePublishGrants(...host);
  const [home, game] = host;
  /**
   * Kept with the build. A grant that the host changed while the game was building does not cover it. Staging already
   * refused every file without its grant except a street address, so with one in the source the record stays open: that
   * build counts as one that may hold granted files, also after its grant is gone (#3732).
   */
  const record = (source: string, git: ReleaseGit): { hostFileGrants?: boolean } => {
    if (!isDeepStrictEqual(hostFileGrants(home, game), files))
      throw new CommandError('the host file grants changed while the game was building; run gm publish again');
    if (files?.length) return { hostFileGrants: true };
    const listed = git(['-C', source, 'ls-files', '-z']);
    if (!listed.ok) throw new CommandError('cannot list the files of the published source');
    const paths = listed.out.split('\0').filter(Boolean);
    return paths.some((path) => mayNeedStreetGrant(source, path)) ? {} : { hostFileGrants: false };
  };
  return { blobs, files, record };
}

/** Written by publish staging for `gm build assets` in the sandbox. The release check never reads it. */
export const STAGED_FILE_GRANTS = '.ogm-file-grants.json';

/**
 * The host's grants this game can use (#3660): its lock must say the game is private, and a copy of a library file needs
 * the host library's own cards to offer it for free. Undefined when the game cannot have grants.
 */
export async function usableFileGrants(
  lock: AssetsLock | null,
  assetsRoot: string | null,
  grants: readonly HostFileGrant[] | undefined,
): Promise<HostFileGrant[] | undefined> {
  if (!grants || lock?.audience !== 'private') return undefined;
  const copies = new Set(grants.filter(({ allow }) => allow === 'library-copy').map(({ sha256 }) => sha256));
  const free = copies.size && assetsRoot ? await freeLibraryHashes(assetsRoot, copies) : new Set<string>();
  return grants.filter(({ allow, sha256 }) => allow !== 'library-copy' || free.has(sha256));
}

/** The grants publish staging left for this build; undefined for a build outside `gm publish`. */
export async function stagedFileGrants(staged: string | null): Promise<HostFileGrant[] | undefined> {
  if (!staged) return undefined;
  const text = await readFile(join(staged, STAGED_FILE_GRANTS), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  return text === undefined ? undefined : (JSON.parse(text) as HostFileGrant[]);
}

/** The first of these files that no grant allows with the bytes it has on disk now. */
export async function ungrantedFile(
  grants: readonly HostFileGrant[] | undefined,
  allow: HostFileGrant['allow'],
  root: string,
  files: readonly { path: string; sha256: string }[],
): Promise<string | undefined> {
  for (const { path, sha256 } of files) {
    const granted = grantsFile(grants, allow, { path: posix.normalize(path), sha256 });
    const read = granted && (await sha256File(resolve(root, path)).catch(() => undefined));
    if (read !== sha256) return path;
  }
  return undefined;
}
