import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import {
  LIBRARY_INVENTORY_FILE,
  inventoryMatches,
  inventorySources,
  parseLibraryInventory,
  verifyLibraryInventory,
  type LibraryInventory,
} from '@ogm/asset-cards';
import type { LockEntry } from '@ogm/contracts';
import { derivativeFailures } from '@ogm/game-repo-template';

import { readInventoryText } from './inventory-io.js';

export const STAGED_INVENTORY_MARKER = '.ogm-verified-inventory';

type GameInventory = { inventory: LibraryInventory; digest: string; text: string };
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

async function isStagedLibrary(root: string, stagedRoot: string | undefined, digest: string): Promise<boolean> {
  if (!stagedRoot || resolve(stagedRoot) !== resolve(root)) return false;
  // A complete host catalogue must always be compared, even if a caller supplies the staging environment value.
  try {
    await stat(join(root, 'catalog.json'));
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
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
): Promise<GameInventory> {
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
  return snapshot;
}

/** Publish checks its pinned snapshot freshly against the real host, even for a previously verified scan. */
export async function checkedPublishInventory(cwd: string, root: string | null, assets: LockEntry[]) {
  const vendored = assets.filter((entry) => (entry.source ?? 'vendored') === 'vendored');
  const hasSnapshot = await lstat(join(cwd, LIBRARY_INVENTORY_FILE)).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  if (!vendored.length && !hasSnapshot) return undefined;
  const { inventory, digest } = await checkedGameInventory(cwd, root, { fresh: true, requireHost: true, pinned: true });
  const failures = derivativeFailures(assets, [], inventorySources(inventory));
  if (failures.length) throw new Error(failures[0]!.detail);
  const hashes = new Set(vendored.flatMap((entry) => [entry.sha256, ...(entry.files ?? []).map((f) => f.sha256)]));
  if (inventoryMatches(inventory, hashes, vendored).size) throw new Error('vendored file matches a library asset');
  return digest;
}
