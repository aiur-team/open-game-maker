import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

import type { HostFileGrant, PublishBlobGrant } from '@ogm/asset-cards/host-grants';

import { CommandError } from './command.js';
import { committedOverlayDirectory } from './publish-overlay.js';
import { legacyBlobGrants, stagePublishAssets, stagingError } from './publish-assets.js';
import { forkBuildRecipe, readGamePackage } from './fork-build.js';
import { publishAssetManifests, readPublishInventory } from './publish-inventory.js';
import { isScannedSource } from './references.js';
import {
  checkPublishScripts,
  checkPublishSource,
  checkPublishTestConfiguration,
  type SourceRefusal,
} from './publish-source-check.js';

const inventoryPaths = new Set(['host-media', ...publishAssetManifests]);
const packagePaths = new Set(['package.json', '.ogm-build.json', 'package-lock.json', 'npm-shrinkwrap.json']);
const maxBytes = 256 * 1024 * 1024;

type Entry = { sha: string; path: string; mode: string; type: string };
type Git = (args: string[], input?: Buffer) => Buffer;

export class PublishHostUnavailable extends Error {}

function requireHostRoot(root: string | null, name: string) {
  try {
    if (root && statSync(root).isDirectory()) return;
  } catch {
    // A missing or unreadable host root is not a fault in the game commit.
  }
  throw new PublishHostUnavailable(`host ${name} is unavailable`);
}

function materialize(snapshot: string, entry: Entry, git: Git) {
  const target = join(snapshot, entry.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, git(['cat-file', 'blob', entry.sha]));
}

function gitSetting(git: Git, name: string): string {
  try {
    return git(['config', '--get', name]).toString('utf8').trim().toLowerCase();
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 1) return '';
    throw error;
  }
}

/** A publish checkout must not transform the bytes this offline check inspected. */
function checkAttributes(git: Git, commit: string, prefix: string, entries: Entry[]): SourceRefusal | undefined {
  const autocrlf = gitSetting(git, 'core.autocrlf');
  const eol = gitSetting(git, 'core.eol');
  if (['true', 'yes', 'on', '1'].includes(autocrlf) || eol === 'crlf')
    return { name: 'package', code: 'path', detail: 'Git checkout configuration changes committed source' };
  const paths = entries.filter(({ type }) => type === 'blob').map(({ path }) => `${prefix}${path}`);
  if (!paths.length) return;
  const output = git(
    ['check-attr', `--source=${commit}`, '--stdin', '-z', '--all'],
    Buffer.from(`${paths.join('\0')}\0`),
  )
    .toString('utf8')
    .split('\0');
  for (let at = 0; at + 2 < output.length; at += 3) {
    const [path, attribute, value] = output.slice(at, at + 3);
    if (
      ['filter', 'working-tree-encoding', 'ident', 'eol', 'text'].includes(attribute!) &&
      !(attribute === 'text' && value === 'unset')
    )
      return {
        name: 'package',
        code: 'path',
        detail: `${path}: checkout attribute ${attribute} changes committed source`,
      };
  }
}

function checkPackage(
  snapshot: string,
  options: { gamePath: string; checkout: string; commit: string; standalone: boolean },
): SourceRefusal | undefined {
  const folder = options.gamePath || '.';
  if (!existsSync(join(snapshot, 'package.json')))
    return {
      name: 'package',
      code: 'path',
      detail: `${folder} has no package.json in ${options.checkout} at ${options.commit}`,
    };
  try {
    if (options.standalone) forkBuildRecipe(snapshot, snapshot);
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') throw error;
    return {
      name: 'build recipe',
      code: 'path',
      detail: error instanceof Error ? error.message : 'invalid package metadata',
    };
  }
}

async function checkSnapshot(
  snapshot: string,
  entries: Entry[],
  options: {
    listed: boolean;
    instanceAudience: 'public' | 'private';
    visibility: 'public' | 'private';
    assetsRoot: string | null;
    blobRoot: string | null;
    standaloneGrants: ReadonlyMap<string, PublishBlobGrant> | undefined;
    fileGrants?: readonly HostFileGrant[] | undefined;
    standalone: boolean;
    overlay: '' | 'ogm';
    gamePath: string;
    checkout: string;
    commit: string;
  },
  git: Git,
): Promise<SourceRefusal | undefined> {
  const metadataRoot = join(snapshot, options.overlay);
  const packageRefusal = checkPackage(metadataRoot, { ...options, gamePath: options.overlay || options.gamePath });
  if (packageRefusal) return packageRefusal;
  const sourceRefusal = await checkPublishSource(metadataRoot, options.listed, options.instanceAudience);
  if (sourceRefusal) return sourceRefusal;
  let pkg: ReturnType<typeof readGamePackage>;
  try {
    pkg = readGamePackage(metadataRoot, options.standalone);
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') throw error;
    return {
      name: 'package',
      code: 'path',
      detail: error instanceof Error ? error.message : 'invalid package metadata',
    };
  }
  const scriptsRefusal = checkPublishScripts(pkg.scripts, options.overlay || options.gamePath || '.');
  if (scriptsRefusal) return scriptsRefusal;
  const inventory = await readPublishInventory(metadataRoot);
  const assets = inventory.lock?.assets ?? [];
  if (
    entries.some(({ path }) => path === `${options.overlay ? `${options.overlay}/` : ''}assets.inventory.json`) ||
    assets.some(({ source }) => source === 'library')
  )
    requireHostRoot(options.assetsRoot, 'asset library');
  if (assets.some(({ source }) => source === 'blob')) requireHostRoot(options.blobRoot, 'blob store');
  const pinned = new Set(
    assets
      .filter((entry) => (entry.source ?? 'vendored') === 'vendored')
      .flatMap((entry) =>
        [entry.path, ...(entry.files ?? []).map((file) => file.path)].map((path) => posix.normalize(path)),
      ),
  );
  for (const entry of entries) {
    if (!pinned.has(entry.path)) continue;
    if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode))
      return { name: 'asset lock', code: 'rights', detail: `${entry.path}: publish asset must be a regular file` };
    materialize(snapshot, entry, git);
  }
  try {
    const privateDelivery = options.listed && options.instanceAudience === 'private';
    await stagePublishAssets(
      snapshot,
      null,
      options.assetsRoot,
      options.blobRoot,
      privateDelivery ? 'private' : options.visibility,
      options.standalone ? options.standaloneGrants : await legacyBlobGrants(metadataRoot),
      null,
      metadataRoot,
      options.fileGrants,
    );
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') throw error;
    return { name: 'asset lock', code: 'rights', detail: stagingError(error) };
  }
  return checkPublishTestConfiguration(
    pkg.scripts?.test ?? '',
    options.standalone && existsSync(join(metadataRoot, '.ogm-build.json')),
    pkg.scripts?.['ogm:test-build'],
  );
}

/** Materialize only committed files the CLI checks, without running checkout filters or Git attributes. */
export async function checkCommittedSource(options: {
  checkout: string;
  commit: string;
  gamePath: string;
  env: Record<string, string>;
  listed: boolean;
  instanceAudience: 'public' | 'private';
  visibility: 'public' | 'private';
  assetsRoot: string | null;
  blobRoot: string | null;
  standaloneGrants: ReadonlyMap<string, PublishBlobGrant> | undefined;
  fileGrants?: readonly HostFileGrant[] | undefined;
}): Promise<SourceRefusal | undefined> {
  const git: Git = (args, input) =>
    execFileSync('git', ['-C', options.checkout, ...args], {
      env: options.env,
      input,
      maxBuffer: maxBytes,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
  const gamePath = options.gamePath.replace(/\/+$/u, '');
  let overlay: '' | 'ogm';
  try {
    overlay = committedOverlayDirectory((args) => git(args).toString('utf8'), options.commit, gamePath);
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return { name: 'package', code: 'path', detail: error.message };
  }
  const prefix = gamePath ? `${gamePath}/` : '';
  const metadataPrefix = overlay ? `${overlay}/` : '';
  const tree = git(['ls-tree', '-r', '-t', '-z', '--full-tree', options.commit, ...(prefix ? ['--', prefix] : [])]);
  if (!Buffer.from(tree.toString('utf8'), 'utf8').equals(tree))
    return { name: 'package', code: 'path', detail: 'committed source paths must be valid UTF-8' };
  const entries: Entry[] = [];
  const selected: Entry[] = [];
  for (const line of tree.toString('utf8').split('\0').filter(Boolean)) {
    const match = /^(\d+) (\w+) ([0-9a-f]{40})\t([\s\S]+)$/u.exec(line);
    if (!match) throw new Error('invalid committed source tree');
    if (match[2] === 'tree' && prefix.startsWith(`${match[4]}/`)) continue;
    if (!match[4]!.startsWith(prefix)) throw new Error('invalid committed source tree');
    const path = match[4]!.slice(prefix.length);
    const entry = { sha: match[3]!, mode: match[1]!, type: match[2]!, path };
    entries.push(entry);
    if (!path.startsWith(metadataPrefix)) continue;
    const metadataPath = path.slice(metadataPrefix.length);
    if (metadataPath === 'src' && entry.type !== 'tree')
      return { name: 'asset lock', code: 'path', detail: 'src: publish source must be a directory' };
    if (metadataPath === 'index.html' && entry.type === 'tree')
      return { name: 'asset lock', code: 'path', detail: 'index.html: publish source must be a regular file' };
    if (match[1] === '120000' && (metadataPath === 'src' || metadataPath.startsWith('src/')))
      return { name: 'asset lock', code: 'path', detail: `${path}: publish source must be a regular file` };
    const packagePath = metadataPath === 'package.json' || (!gamePath && packagePaths.has(metadataPath));
    if (!inventoryPaths.has(metadataPath) && !packagePath && metadataPath !== 'src' && !isScannedSource(metadataPath))
      continue;
    if (match[2] === 'tree') {
      if (inventoryPaths.has(metadataPath) && metadataPath !== 'host-media')
        return { name: 'asset lock', code: 'path', detail: `${path}: publish inventory must be a regular file` };
      if (packagePath)
        return { name: 'package', code: 'path', detail: `${path}: publish metadata must be a regular file` };
      continue;
    }
    if (match[2] !== 'blob' || !['100644', '100755'].includes(match[1]!))
      return { name: 'asset lock', code: 'path', detail: `${path}: publish source must be a regular file` };
    selected.push(entry);
  }
  if (gamePath && !entries.some(({ type }) => type === 'blob' || type === 'commit'))
    return { name: 'asset lock', code: 'path', detail: 'release commit does not contain the game folder' };
  const attributeRefusal = checkAttributes(git, options.commit, prefix, entries);
  if (attributeRefusal) return attributeRefusal;

  const scratch = mkdtempSync(join(tmpdir(), 'gm-publish-source-'));
  /* Provenance grants bind to the game folder name; a standalone repository has none (`_` never names a game). */
  const snapshot = join(scratch, gamePath ? posix.basename(gamePath) : '_standalone');
  try {
    mkdirSync(snapshot);
    for (const entry of selected) materialize(snapshot, entry, git);
    return await checkSnapshot(snapshot, entries, { ...options, standalone: !gamePath, overlay }, git);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
