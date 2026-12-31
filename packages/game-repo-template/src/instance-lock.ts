import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';

import { integrityOf } from '@ogm/core-release';
import { parse, stringify } from 'yaml';

import type { PinnedManifest } from './core-pin.js';

type Json = Record<string, unknown>;
type File = { path: string; content: string | Uint8Array };

const RESOLVED =
  'name version dependencies devDependencies optionalDependencies dependenciesMeta peerDependencies peerDependenciesMeta';
/** Every kind of dependency a game may name. pnpm reads more: folders of the host, any address, git. */
const REGISTRY = /^(?:(?:npm:(?:@[\w.-]+\/)?[\w.-]+(?:@|$)|workspace:)?(?!\.)[\w .<>=~^*|+-]*)$/u;
const LOCAL = /^(?:file|link):(?!\/)([\w@.+/-]+)$/u;

/** Refuses a path that leaves the checkout, directly or through a link that the game committed. */
export async function assertOwnPath(root: string, path: string): Promise<void> {
  const parts = posix.normalize(path).split('/');
  if (posix.isAbsolute(path) || parts[0] === '..') throw new Error(`${path} is outside the checkout`);
  for (let index = 1; index <= parts.length; index += 1) {
    const at = parts.slice(0, index).join('/');
    const stat = await lstat(join(root, at)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!stat) return;
    if (stat.isSymbolicLink()) throw new Error(`${at} is a link; the game must hold the file itself`);
  }
}

export async function ownText(root: string, path: string): Promise<string> {
  await assertOwnPath(root, path);
  return readFile(join(root, path), 'utf8');
}

const resolved = (manifest: Json): Json =>
  Object.fromEntries(RESOLVED.split(' ').flatMap((field) => (field in manifest ? [[field, manifest[field]]] : [])));

/** The local paths a manifest or an override list names, from the lockfile's folder. */
function localPaths(folder: string, sections: readonly unknown[]): string[] {
  const values = sections.flatMap((section) => (typeof section === 'object' ? Object.values(section ?? {}) : []));
  return values.flatMap((value) => {
    /* peerDependenciesMeta and dependenciesMeta hold settings. */
    if (typeof value !== 'string') return [];
    const path = LOCAL.exec(value)?.[1];
    if (path !== undefined) return [within(posix.join(folder, path))];
    if (REGISTRY.test(value)) return [];
    throw new Error(`${value} is not an npm version or a file inside the repository`);
  });
}

/** A path that stays below the lockfile's folder. */
function within(path: string): string {
  if (posix.isAbsolute(path) || posix.normalize(path).split('/')[0] === '..')
    throw new Error(`${path} is outside the folder of the lockfile`);
  return posix.normalize(path);
}

/**
 * Stands in for a folder's archives with ones that hold only the manifest checked here. Two readers can disagree about
 * which file of an odd archive is its manifest, so pnpm never opens the game's own. Returns [own, stand-in] hashes.
 */
async function standInArchives(from: string, to: string, work: string): Promise<[string, string][]> {
  await mkdir(to, { recursive: true });
  const hashes: [string, string][] = [];
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.tgz')) continue;
    const own = join(from, entry.name);
    const [unpacked, packed] = [await mkdtemp(join(work, 'archive-')), await mkdtemp(join(work, 'stand-in-'))];
    const only = ['--strip-components=1', '--wildcards', '*/package.json'];
    await promisify(execFile)('tar', ['-xzf', own, '-C', unpacked, ...only]);
    const manifest = JSON.parse(await ownText(unpacked, 'package.json')) as Json;
    const { dependencies, optionalDependencies, peerDependencies } = manifest;
    if (localPaths('.', [dependencies, optionalDependencies, peerDependencies]).length)
      throw new Error(`${entry.name} depends on a file`);
    await mkdir(join(packed, 'package'));
    await writeFile(join(packed, 'package/package.json'), JSON.stringify(manifest));
    /* Its own path keeps two archives with one manifest apart. */
    await writeFile(join(packed, 'package/path'), own);
    await promisify(execFile)('tar', ['-czf', join(to, entry.name), '-C', packed, 'package']);
    hashes.push([integrityOf(await readFile(own)), integrityOf(await readFile(join(to, entry.name)))]);
  }
  return hashes;
}

/** Each package's own lines in a lockfile, by its key. */
function packageEntries(lock: string): Map<string, string> {
  const section = /^packages:\n\n([\s\S]*?)(?=^\S|$(?![\s\S]))/mu.exec(lock)?.[1] ?? '';
  return new Map(section.split(/(?=^ {2}\S)/mu).map((entry) => [entry.slice(0, entry.indexOf('\n')), entry]));
}

/**
 * pnpm may refresh the deprecation notice of a package that did not change. That would touch packages of other games,
 * so such an entry keeps its old lines.
 */
export function keepEntries(before: string, after: string): string {
  const facts = (entry: string) => entry.replace(/^ {4}deprecated:.*\n(?: {6}.*\n)*/mu, '');
  const next = packageEntries(after);
  let lock = after;
  for (const [key, entry] of packageEntries(before)) {
    const now = next.get(key);
    if (now && now !== entry && facts(now) === facts(entry)) lock = lock.replace(now, () => entry);
  }
  return lock;
}

const RESOLUTIONS = new Set(['importers', 'packages', 'snapshots']);

/** Fails when the private copy missed a setting: only the overrides of the packages that moved may be gone. */
function assertSameSettings(before: Json, after: Json, moved: readonly string[]): void {
  const settings = (lock: Json): Json => ({
    ...Object.fromEntries(Object.entries(lock).filter(([field]) => !RESOLUTIONS.has(field))),
    overrides: Object.fromEntries(
      Object.entries((lock.overrides ?? {}) as Json).filter(([name]) => !moved.includes(name)),
    ),
  });
  const [old, now] = [settings(before), settings(after)];
  for (const field of new Set([...Object.keys(old), ...Object.keys(now)])) {
    /* A lockfile without settings has pnpm's defaults, which pnpm then writes out. */
    if (field === 'settings' && old[field] === undefined) continue;
    if (!isDeepStrictEqual(old[field], now[field]))
      throw new Error(`the lockfile's ${field} would change; this command does not carry that setting over`);
  }
}

/**
 * Resolves the lockfile of a game that nobody has checked yet. pnpm and corepack run settings, hooks and even other
 * package managers that the folder they start in names, and read the host's own tokens. So they start in a private copy
 * that holds only names, versions and archives, with an empty home. The checkout is not changed.
 */
export async function resolveLock(input: {
  checkout: string;
  /** The folder of the lockfile, and the game's own folder: both from the checkout, empty for its root. */
  lockFolder: string;
  game: string;
  manifest: PinnedManifest;
  /** The packages that move to `files`. */
  names: readonly string[];
  files: readonly File[];
  /** An empty private folder. */
  work: string;
  env: Readonly<Record<string, string | undefined>>;
}): Promise<string> {
  const { checkout, lockFolder, game, manifest, names, files, work, env } = input;
  const at = (path: string) => posix.join(lockFolder, path);
  const own = posix.relative(lockFolder, game) || '.';
  const lockText = await ownText(checkout, at('pnpm-lock.yaml'));
  const lock = parse(lockText, { maxAliasCount: 0 }) as Json & { importers?: Json; settings?: Json };
  const project = join(work, 'project');
  const put = async (path: string, content: string | Uint8Array) => {
    await mkdir(dirname(join(project, path)), { recursive: true });
    await writeFile(join(project, path), content);
  };
  const local: string[] = [];
  const hashes: [string, string][] = [];
  const importers = [...new Set([own, ...Object.keys(lock.importers ?? {})])].map(within);
  for (const importer of importers) {
    const path = at(`${importer}/package.json`);
    const read = importer === own ? manifest : (JSON.parse(await ownText(checkout, path)) as Json);
    const overrides = importer === '.' ? (read.pnpm as PinnedManifest['pnpm'])?.overrides : undefined;
    const kept = resolved(read);
    local.push(...localPaths(importer, Object.values(kept)), ...localPaths('.', [overrides]));
    await put(`${importer}/package.json`, JSON.stringify(overrides ? { ...kept, pnpm: { overrides } } : kept));
  }
  const added = new Set(files.map(({ path }) => posix.dirname(posix.join(own, path))));
  for (const folder of new Set(local.filter((path) => path.endsWith('.tgz')).map((path) => posix.dirname(path)))) {
    if (added.has(folder)) continue;
    await assertOwnPath(checkout, at(folder));
    hashes.push(...(await standInArchives(join(checkout, at(folder)), join(project, folder), work)));
  }
  for (const { path, content } of files) await put(posix.join(own, path), content);
  const swap = (lock: string, pairs: string[][]) =>
    pairs.reduce((text, [from, to]) => text.replaceAll(from!, to!), lock);
  await put('pnpm-lock.yaml', swap(lockText, hashes));
  await put('.npmrc', `auto-install-peers=${lock.settings?.autoInstallPeers !== false}\n`);
  if (own !== '.') {
    const { overrides } = parse(await ownText(checkout, at('pnpm-workspace.yaml'))) as Json;
    localPaths('.', [overrides]);
    const packages = importers.filter((importer) => importer !== '.');
    await put('pnpm-workspace.yaml', stringify({ packages, ...(overrides ? { overrides } : {}) }));
  }

  const home = join(work, 'home');
  await mkdir(home);
  const cache = env.XDG_CACHE_HOME ?? join(env.HOME ?? home, '.cache');
  const args = ['install', '--lockfile-only', '--ignore-scripts', '--ignore-pnpmfile', '--prefer-offline'];
  if (own === '.') args.push('--ignore-workspace');
  await promisify(execFile)('pnpm', args, {
    cwd: project,
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...(env.PATH ? { PATH: env.PATH } : {}),
      ...{ CI: 'true', HOME: home, GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0' },
      ...{ COREPACK_ENV_FILE: '0', COREPACK_ENABLE_PROJECT_SPEC: '0', COREPACK_ENABLE_AUTO_PIN: '0' },
      COREPACK_HOME: env.COREPACK_HOME ?? join(cache, 'node', 'corepack'),
      npm_config_cache_dir: join(cache, 'pnpm'),
      npm_config_manage_package_manager_versions: 'false',
    },
  }).catch((error: Error & { stdout?: string }) => {
    throw new Error(`pnpm could not lock the instance packages: ${(error.stdout || error.message).slice(-800)}`);
  });
  const written = await readFile(join(project, 'pnpm-lock.yaml'), 'utf8');
  const next = swap(
    written,
    hashes.map(([own, standIn]) => [standIn, own]),
  );
  assertSameSettings(lock, parse(next) as Json, names);
  return keepEntries(lockText, next);
}
