import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import {
  LIBRARY_INVENTORY_FILE,
  inventoryMatches,
  inventorySources,
  libraryMatches,
  packOf,
  parseLibraryInventory,
  uncoveredPacks,
  verifiedAssetSources,
  verifyLibraryInventory,
  type LibraryInventory,
} from '@ogm/asset-cards';
import { noFileGrant, type HostFileGrant } from '@ogm/asset-cards/host-grants';
import type { LockEntry } from '@ogm/contracts';
import { derivativeFailures, derivativeSourceIds, type DerivativeSource } from '@ogm/game-repo-template';

import { STAGED_FILE_GRANTS, ungrantedFile } from './file-grants.js';
import { readInventoryText } from './inventory-io.js';

export const STAGED_INVENTORY_MARKER = '.ogm-verified-inventory';

type GameInventory = { inventory: LibraryInventory; digest: string; text: string };
/** `host` is the library the snapshot was compared with, when there was one. */
type CheckedInventory = GameInventory & { host?: string };
const git = promisify(execFile);
const gitEnv = {
  PATH: '/usr/bin:/bin',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_ALLOW_PROTOCOL: '',
  GIT_NO_LAZY_FETCH: '1',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_TERMINAL_PROMPT: '0',
};

/** Read without following a game-controlled link or blocking on a special file. */
async function readGameInventory(cwd: string): Promise<GameInventory> {
  const path = join(cwd, LIBRARY_INVENTORY_FILE);
  try {
    const text = await readInventoryText(path);
    return { inventory: parseLibraryInventory(text), digest: createHash('sha256').update(text).digest('hex'), text };
  } catch (error) {
    throw new Error(`${LIBRARY_INVENTORY_FILE} is missing or invalid: ${error instanceof Error ? error.message : ''}`, {
      cause: error,
    });
  }
}

async function gitUnavailable(cwd: string): Promise<boolean> {
  for (let folder = resolve(cwd); ; folder = dirname(folder)) {
    const path = join(folder, '.git');
    try {
      const info = await lstat(path);
      let gitdir = path;
      if (info.isFile()) {
        const match = /^gitdir: (.+)\s*$/u.exec(await readFile(path, 'utf8'));
        if (!match) return false;
        gitdir = resolve(folder, match[1]!);
      } else if (info.isDirectory()) {
        const hasHead = await lstat(join(path, 'HEAD')).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return false;
            throw error;
          },
        );
        if (!hasHead) {
          if ((await readdir(path)).length) return false;
          if (dirname(folder) === folder) return true;
          continue;
        }
      }
      await access(gitdir, constants.R_OK | constants.X_OK);
      return false;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EACCES' || code === 'EPERM') return true;
      if (code !== 'ENOENT') throw error;
      if (
        await lstat(path).then(
          () => true,
          () => false,
        )
      )
        return true;
    }
    if (dirname(folder) === folder) return true;
  }
}

async function requireCommittedInventory(cwd: string, text: string, staged: boolean): Promise<void> {
  try {
    const options = { env: gitEnv, maxBuffer: 256 * 1024 * 1024 };
    const top = (await git('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], options)).stdout.trim();
    const path = relative(top, join(resolve(cwd), LIBRARY_INVENTORY_FILE));
    if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new Error('outside checkout');
    const committed = await git('git', ['-C', cwd, 'show', `HEAD:${path.split(sep).join('/')}`], options);
    if (committed.stdout !== text) throw new Error('working snapshot differs from HEAD');
  } catch (error) {
    if (staged && (await gitUnavailable(cwd))) return;
    throw new Error(`${LIBRARY_INVENTORY_FILE} must match the committed HEAD; commit the refreshed inventory`, {
      cause: error,
    });
  }
}

/** What a sandboxed build has in place of the host library: the digest checked against it, and the usable grants. */
export async function writeStagedEvidence(
  staged: string,
  digest: string | undefined,
  grants: readonly HostFileGrant[] | undefined,
): Promise<void> {
  await mkdir(join(staged, 'packs'), { recursive: true });
  if (digest) await writeFile(join(staged, STAGED_INVENTORY_MARKER), `${digest}\n`);
  if (grants) await writeFile(join(staged, STAGED_FILE_GRANTS), JSON.stringify(grants));
}

/** Whether this is the asset folder publish staging made for a sandboxed build. */
export async function isStagedRoot(root: string | null, stagedRoot: string | undefined): Promise<boolean> {
  if (!root || !stagedRoot || resolve(stagedRoot) !== resolve(root)) return false;
  // A complete host catalogue must always be compared, even if a caller supplies the staging environment value.
  try {
    await stat(join(root, 'catalog.json'));
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return true;
}

async function isStagedLibrary(root: string, stagedRoot: string | undefined, digest: string): Promise<boolean> {
  if (!(await isStagedRoot(root, stagedRoot))) return false;
  return (await readFile(join(root, STAGED_INVENTORY_MARKER), 'utf8').catch(() => '')) === `${digest}\n`;
}

/** Use the snapshot offline; whenever a real host library is available, check it for drift. */
export async function checkedGameInventory(
  cwd: string,
  root: string | null,
  options: {
    fresh?: boolean;
    requireHost?: boolean;
    stagedRoot?: string;
    pinned?: boolean;
    committedRoot?: string;
  } = {},
): Promise<CheckedInventory> {
  const snapshot = await readGameInventory(cwd);
  const staged = root && !options.requireHost && (await isStagedLibrary(root, options.stagedRoot, snapshot.digest));
  if (!options.pinned) await requireCommittedInventory(options.committedRoot ?? cwd, snapshot.text, Boolean(staged));
  if (!root) {
    if (options.requireHost) throw new Error('asset library is required for publishing');
    return snapshot;
  }
  try {
    await stat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || options.requireHost) throw error;
    return snapshot;
  }
  if (staged) return snapshot;
  try {
    await verifyLibraryInventory(root, snapshot.inventory, { fresh: options.fresh });
  } catch (error) {
    throw new Error(`asset inventory mismatch: ${error instanceof Error ? error.message : ''}`, { cause: error });
  }
  return { ...snapshot, host: root };
}

export function hasGameInventory(cwd: string): Promise<boolean> {
  return lstat(join(cwd, LIBRARY_INVENTORY_FILE)).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
}

const isVendored = (entry: LockEntry) => (entry.source ?? 'vendored') === 'vendored';
const lockedFiles = (entry: LockEntry) => [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];
const lockedHashes = (entry: LockEntry) => lockedFiles(entry).map((file) => file.sha256);

/** What a check without a snapshot covered: the game's vendored files and the sources its assets derive from. */
export function hostCheckDigest(assets: readonly LockEntry[]): string {
  const hashes = [...new Set(assets.filter(isVendored).flatMap(lockedHashes))].sort();
  const sources = [...new Set(assets.flatMap(derivativeSourceIds))].sort();
  return createHash('sha256')
    .update(JSON.stringify({ check: 'host', hashes, sources }))
    .digest('hex');
}

type HostGameCheck = { sources: ReadonlyMap<string, DerivativeSource>; matches: Set<string> };

/**
 * A game without a committed snapshot is checked against the real host library. Rights come from the current cards of
 * the sources it derives from; vendored files are compared with every file on the host; and pack completeness is
 * required only for the packs the game ships, so a stale count in an unrelated pack never blocks it.
 */
export async function hostGameCheck(
  root: string,
  assets: readonly LockEntry[],
  filesRoot: string,
): Promise<HostGameCheck> {
  const vendored = assets.filter(isVendored);
  const sizes = await vendoredSizes(vendored, filesRoot);
  const sourceIds = assets.flatMap(derivativeSourceIds);
  const packs = new Set(
    [...assets.map((entry) => entry.id), ...sourceIds].flatMap((id) => {
      const pack = packOf(id);
      return pack ? [pack] : [];
    }),
  );
  const sources = await verifiedAssetSources(root, sourceIds);
  const matches = await libraryMatches(root, new Set(vendored.flatMap(lockedHashes)), sizes, vendored, packs);
  return { sources, matches };
}

/**
 * What a checked snapshot says about a game's assets. It knows only the packs of `locked`, the entries it was made
 * from, so where there is a library the files are also compared with all of it.
 */
export async function snapshotGameCheck(
  { inventory, host }: CheckedInventory,
  locked: readonly LockEntry[],
  files: { hashes: ReadonlySet<string>; sizes: () => Promise<ReadonlySet<number>>; entries: readonly LockEntry[] },
): Promise<HostGameCheck> {
  const uncovered = uncoveredPacks(
    inventory,
    locked.flatMap((entry) => [entry.id, ...derivativeSourceIds(entry)]),
  );
  if (uncovered.length)
    throw new Error(`${LIBRARY_INVENTORY_FILE} does not cover ${uncovered.join(', ')}; run gm assets inventory`);
  const matches = inventoryMatches(inventory, files.hashes, files.entries);
  if (host) {
    const packs = new Set(inventory.packs);
    for (const hash of await libraryMatches(host, files.hashes, await files.sizes(), files.entries, packs))
      matches.add(hash);
  }
  return { sources: inventorySources(inventory), matches };
}

/** The sizes of a game's own files, so that a library search only hashes files of those sizes. */
export async function vendoredSizes(vendored: readonly LockEntry[], filesRoot: string): Promise<Set<number>> {
  const sizes = new Set<number>();
  for (const entry of vendored) {
    for (const path of [entry.path, ...(entry.files ?? []).map((file) => file.path)]) {
      const info = await lstat(resolve(filesRoot, path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!info) continue;
      if (!info.isFile()) throw new Error(`${path} must be a regular file`);
      sizes.add(info.size);
    }
  }
  return sizes;
}

/** Without a snapshot, check the host; null when publish staging already checked these exact assets. */
export async function hostGameAssets(
  cwd: string,
  root: string | null,
  assets: readonly LockEntry[],
  stagedRoot?: string,
): Promise<HostGameCheck | null> {
  if (!root) throw new Error(`${LIBRARY_INVENTORY_FILE} is missing or invalid: no asset library is available to check`);
  if (await isStagedLibrary(root, stagedRoot, hostCheckDigest(assets))) return null;
  return hostGameCheck(root, assets, cwd);
}

/** Library bytes stay out of a game, except for the exact files the host let it keep (#3660). */
async function requireNoCopies(
  vendored: readonly LockEntry[],
  matches: ReadonlySet<string>,
  filesRoot: string,
  grants: readonly HostFileGrant[] | undefined,
): Promise<void> {
  const copies = vendored.flatMap(lockedFiles).filter((file) => matches.has(file.sha256));
  const path = await ungrantedFile(grants, 'library-copy', filesRoot, copies);
  if (path === undefined) return;
  throw new Error(`vendored file matches a library asset${grants ? `: ${path}${noFileGrant('library-copy')}` : ''}`);
}

/**
 * Publish checks its pinned snapshot freshly against the real host, even for a previously verified scan. A game
 * without a snapshot is checked against the host directly (hostGameCheck), with its vendored files read from `filesRoot`.
 * All `assets` are checked; the digest names only `gameAssets`, because the build reads assets.lock.json alone (#3537).
 */
export async function checkedPublishInventory(
  cwd: string,
  root: string | null,
  assets: LockEntry[],
  filesRoot = cwd,
  gameAssets = assets,
  grants?: readonly HostFileGrant[],
) {
  const vendored = assets.filter(isVendored);
  const hasSnapshot = await hasGameInventory(cwd);
  if (!vendored.length && !hasSnapshot) return undefined;
  if (!hasSnapshot) {
    if (!root) throw new Error('asset library is required for publishing');
    const { sources, matches } = await hostGameCheck(root, assets, filesRoot);
    const failures = derivativeFailures(assets, [], sources);
    if (failures.length) throw new Error(failures[0]!.detail);
    await requireNoCopies(vendored, matches, filesRoot, grants);
    return hostCheckDigest(gameAssets);
  }
  const checked = await checkedGameInventory(cwd, root, { fresh: true, requireHost: true, pinned: true });
  const { sources, matches } = await snapshotGameCheck(checked, gameAssets, {
    hashes: new Set(vendored.flatMap(lockedHashes)),
    sizes: () => vendoredSizes(vendored, filesRoot),
    entries: vendored,
  });
  const failures = derivativeFailures(assets, [], sources);
  if (failures.length) throw new Error(failures[0]!.detail);
  await requireNoCopies(vendored, matches, filesRoot, grants);
  return checked.digest;
}
