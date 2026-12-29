import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { CommandError } from './command.js';

/** Resolve outside the game checkout so its .npmrc cannot select a writable store. */
export function resolvePublishPnpmStore(
  command: { executable: string; env: NodeJS.ProcessEnv },
  cwd: string,
  seed?: string,
): string {
  const store = spawnSync(command.executable, ['store', 'path'], {
    cwd,
    env: command.env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const path = store.status === 0 ? store.stdout.trim() : '';
  if (!isAbsolute(path) || (seed && path !== seed && !resolve(path).startsWith(`${seed}/`))) {
    const output = [store.stdout, store.stderr, store.error?.message]
      .join('\n')
      .trimEnd()
      .split('\n')
      .slice(-3)
      .join('\n');
    throw new CommandError(
      `cannot find the pnpm store: ${output || '(no output)'}\nexit status ${store.status ?? 'none'}, signal ${store.signal ?? 'none'}`,
    );
  }
  mkdirSync(join(path, 'projects'), { recursive: true });
  return path;
}

/** Give one standalone run a disposable copy of its repository's offline dependency seed. */
export function copyStandaloneDependencySeed(
  home: string,
  manager: 'npm' | 'pnpm',
  repository: string,
  slug: string,
  destination: string,
): void {
  const seed = dependencySeedPath(home, manager, repository, slug);
  const info = lstatSync(seed, { throwIfNoEntry: false });
  if (
    !info?.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    realpathSync(seed) !== resolve(seed)
  )
    throw new CommandError('standalone dependency seed must be private and host-owned');
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  copyRegularTree(seed, destination);
}

function dependencySeedPath(home: string, manager: 'npm' | 'pnpm', repository: string, slug: string) {
  const repoHash = createHash('sha256').update(repository.toLowerCase()).digest('hex');
  return join(home, '.config/ogm', manager === 'npm' ? 'npm-cache' : 'pnpm-ci-store', repoHash, slug);
}

export function copyPublishNpmCache(
  home: string,
  { owner, name }: { owner: string; name: string },
  slug: string,
  destination: string,
  bound: boolean,
): void {
  if (
    typeof owner !== 'string' ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u.test(owner) ||
    typeof name !== 'string' ||
    !/^[A-Za-z0-9._-]+$/u.test(name) ||
    name === '.' ||
    name === '..'
  )
    throw new CommandError('npm build recipe needs a registered repository owner and name');
  const repository = `${owner}/${name}`;
  if (bound) return copyStandaloneDependencySeed(home, 'npm', repository, slug, destination);
  const source = dependencySeedPath(home, 'npm', repository, slug);
  if (existsSync(source) && (realpathSync(source) !== source || !lstatSync(source).isDirectory()))
    throw new CommandError('unsafe npm cache source');
  copyRegularTree(source, destination);
}

/** Copy directories and regular files only; never follow links left by a build. */
export function copyRegularTree(from: string, to: string): void {
  let info;
  try {
    info = lstatSync(from);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) copyRegularTree(join(from, name), join(to, name));
  } else if (info.isFile()) {
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { mode: constants.COPYFILE_FICLONE });
  }
}

/** Replaces what an earlier build kept; a copy that fails only costs the next build a cold start. */
export function keepRegularTree(from: string, kept: string, warn: (line: string) => void): void {
  try {
    rmSync(`${kept}.next`, { recursive: true, force: true });
    copyRegularTree(from, `${kept}.next`);
    rmSync(kept, { recursive: true, force: true });
    renameSync(`${kept}.next`, kept);
  } catch (error) {
    warn(`asset cache not kept: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Reuse generated asset work from the registered checkout; cache entries remain content-addressed and validated. */
export function seedAssetCache(sourceGame: string, targetGame: string): void {
  const source = join(sourceGame, '.gm', 'cache', 'assets');
  if (!existsSync(source)) return;
  copyRegularTree(source, join(targetGame, '.gm', 'cache', 'assets'));
}
