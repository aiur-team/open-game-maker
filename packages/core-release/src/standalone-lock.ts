import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { parse } from 'yaml';

import { ReleaseError } from './graph.js';
import { DEFAULT_SCOPE } from './profile.js';
import { standaloneRegistryPackages } from './registry-release.js';
import { isCorePackageName, isInstancePackageName, type CoreReleaseSet } from './release-set.js';
import { coreIdentifier, readCorePin, shortCoreSha } from './version.js';

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const DIRECT = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function sectionEntries(value: unknown, names: readonly string[]): [string, unknown][] {
  return names.flatMap((name) => Object.entries(record(record(value)[name])));
}

/** Existing pin inputs and build metadata must be files in the isolated checkout, never symlinks. */
export async function assertStandaloneFiles(dir: string): Promise<void> {
  const root = await realpath(dir);
  for (const name of [
    'gm.manifest.json',
    'package.json',
    'pnpm-lock.yaml',
    'vendor',
    'vendor/core.json',
    'vendor/core-packages.json',
    '.npmrc',
  ]) {
    const file = join(root, name);
    const actual = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (actual && !(name === 'vendor' ? actual.isDirectory() : actual.isFile())) {
      throw new ReleaseError(`${name} must be a regular checkout path, not a symlink`);
    }
  }
}

async function standaloneLock(dir: string) {
  await assertStandaloneFiles(dir);
  const read = await readFile(join(dir, 'pnpm-lock.yaml'), 'utf8').catch(() => null);
  if (read === null) throw new ReleaseError('a standalone game needs a committed pnpm-lock.yaml');
  const lock = record(parse(read, { maxAliasCount: 0 }) as unknown);
  const importer = record(record(lock.importers)['.']);
  const packages = Object.entries(record(lock.packages));
  if (String(lock.lockfileVersion) !== '9.0' || Object.keys(importer).length === 0 || packages.length === 0) {
    throw new ReleaseError('pnpm-lock.yaml must contain a pnpm 9-format root importer and package resolutions');
  }
  const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as unknown;
  const direct = sectionEntries(manifest, SECTIONS);
  if (!direct.some(([name]) => name === '@gm/sdk')) {
    throw new ReleaseError('the standalone package must declare the SDK');
  }
  return { direct, importer: new Map(sectionEntries(importer, DIRECT)), packages };
}

export async function verifyStandaloneRegistryLock(
  dir: string,
  set: CoreReleaseSet,
  integrities: ReadonlyMap<string, string>,
): Promise<void> {
  const { direct, importer, packages } = await standaloneLock(dir);
  const published = standaloneRegistryPackages(set);
  const destinations = new Map([...published].map(([source, entry]) => [entry.destination, { source, ...entry }]));
  const present = new Set<string>();
  for (const [key, metadata] of packages) {
    const at = key.lastIndexOf('@');
    const name = key.slice(0, at);
    const entry = destinations.get(name);
    if (isCorePackageName(name) || (name.startsWith(`${set.scope}/`) && !entry)) {
      throw new ReleaseError(`pnpm-lock.yaml contains ${name} outside the verified registry closure`);
    }
    if (!entry) continue;
    const integrity = integrities.get(entry.source);
    if (
      key.slice(at + 1) !== entry.version ||
      !integrity ||
      record(record(metadata).resolution).integrity !== integrity
    ) {
      throw new ReleaseError(`pnpm-lock.yaml does not have the released version and integrity for ${entry.source}`);
    }
    present.add(key);
  }

  for (const [source, specifier] of direct) {
    if (!isCorePackageName(source)) continue;
    const entry = published.get(source);
    const locked = record(importer.get(source));
    const key = entry && `${entry.destination}@${entry.version}`;
    if (
      !key ||
      specifier !== set.packages[source] ||
      locked.specifier !== specifier ||
      typeof locked.version !== 'string' ||
      !(locked.version === key || locked.version.startsWith(`${key}(`)) ||
      !present.has(key)
    ) {
      throw new ReleaseError(`${source} is not pinned to the verified release in the root lockfile importer`);
    }
  }
}

function vendorPath(specifier: unknown, sha: string): string {
  if (typeof specifier !== 'string' || !specifier.startsWith('file:')) {
    throw new ReleaseError('vendored core dependencies must use pinned file: tarballs');
  }
  const path = specifier.slice('file:'.length).replace(/^\.\//, '');
  const prefix = `vendor/core/${shortCoreSha(sha)}/`;
  if (!path.startsWith(prefix) || !/^[A-Za-z0-9_.-]+\.tgz$/.test(path.slice(prefix.length))) {
    throw new ReleaseError(`vendored core dependencies must point to tarballs under ${prefix}`);
  }
  return path;
}

async function fileIntegrity(root: string, name: string): Promise<{ bytes: number; integrity: string }> {
  const path = join(root, name);
  if ((await realpath(path)) !== path) throw new ReleaseError(`${name} must not be a symlink`);
  const hash = createHash('sha512');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, integrity: `sha512-${hash.digest('base64')}` };
}

async function vendoredInventory(root: string, sha: string) {
  const inventory = join(root, 'vendor', 'core', shortCoreSha(sha), 'core.json');
  if ((await realpath(inventory)) !== inventory)
    throw new ReleaseError('the vendored core inventory must not be a symlink');
  const text = await readFile(inventory, 'utf8');
  const pin = readCorePin(text);
  if (!pin.ok || pin.pin.sha !== sha)
    throw new ReleaseError('the vendored core inventory does not match vendor/core.json');

  const rootText = await readFile(join(root, 'vendor/core.json'), 'utf8');
  const rootPin = readCorePin(rootText);
  if (!rootPin.ok || rootPin.pin.sha !== sha) throw new ReleaseError('vendor/core.json does not match the core commit');
  const contents = record(record(record(JSON.parse(text)).core).packages);
  const recorded = record(record(record(JSON.parse(rootText)).core).packages);
  const archives = new Map<string, { integrity: string; path: string; version: string }>();
  for (const [source, value] of Object.entries(contents)) {
    const entry = record(value);
    const fromPin = record(recorded[source]);
    if (
      !isCorePackageName(source) ||
      typeof entry.file !== 'string' ||
      typeof entry.version !== 'string' ||
      !entry.version.endsWith(`core.${coreIdentifier(sha)}`) ||
      fromPin.file !== entry.file ||
      fromPin.version !== entry.version ||
      fromPin.integrity !== entry.integrity ||
      fromPin.bytes !== entry.bytes
    ) {
      throw new ReleaseError(`${source} does not match the vendored core pin inventory`);
    }
    const path = vendorPath(`file:${entry.file}`, sha);
    const archive = await fileIntegrity(root, path);
    if (entry.integrity !== archive.integrity || entry.bytes !== archive.bytes) {
      throw new ReleaseError(`the vendored inventory integrity does not match the bytes of ${path}`);
    }
    archives.set(source, { integrity: archive.integrity, path, version: entry.version });
  }
  if (archives.size !== Object.keys(recorded).length)
    throw new ReleaseError('vendor/core.json and the archive inventory differ');
  return archives;
}

const INSTANCE_SPECIFIER = /^file:(?:\.\/)?(vendor\/instance\/[0-9a-f]{12}\/[A-Za-z0-9_.-]+\.tgz)$/;

/** The instance's own packages share core's scope but not its pin: their archives sit in `vendor/instance`. */
function instancePath(specifier: unknown): string | undefined {
  return typeof specifier === 'string' ? INSTANCE_SPECIFIER.exec(specifier)?.[1] : undefined;
}

export async function verifyStandaloneVendoredLock(dir: string, sha: string): Promise<void> {
  const { direct, importer, packages } = await standaloneLock(dir);
  const root = await realpath(resolve(dir));
  const inventory = await vendoredInventory(root, sha);
  const lockedArchives = new Set<string>();
  for (const [key, metadata] of packages) {
    const at = key.indexOf('@', 1);
    if (at < 0) continue;
    const source = key.slice(0, at);
    if (source.startsWith(`${DEFAULT_SCOPE}/`))
      throw new ReleaseError(`${source} is a registry package in a vendored core lock`);
    if (!isCorePackageName(source)) continue;
    const own = isInstancePackageName(source) && instancePath(key.slice(at + 1));
    if (own) {
      const { integrity, tarball } = record(record(metadata).resolution);
      if (instancePath(tarball) !== own || (await fileIntegrity(root, own)).integrity !== integrity)
        throw new ReleaseError(`pnpm-lock.yaml integrity does not match the bytes of ${own}`);
      lockedArchives.add(`${source}@${own}`);
      continue;
    }
    const archive = vendorPath(key.slice(at + 1), sha);
    const entry = inventory.get(source);
    const locked = record(metadata);
    const resolution = record(locked.resolution);
    if (
      !entry ||
      entry.path !== archive ||
      locked.version !== entry.version ||
      vendorPath(resolution.tarball, sha) !== archive ||
      resolution.integrity !== entry.integrity
    ) {
      throw new ReleaseError(`pnpm-lock.yaml integrity does not match the bytes of ${archive}`);
    }
    lockedArchives.add(`${source}@${archive}`);
  }

  for (const [source, specifier] of direct) {
    if (!isCorePackageName(source)) continue;
    const locked = record(importer.get(source));
    const version = typeof locked.version === 'string' ? locked.version.split('(')[0] : undefined;
    const own = isInstancePackageName(source) && instancePath(specifier);
    if (
      own &&
      locked.specifier === specifier &&
      instancePath(version) === own &&
      lockedArchives.has(`${source}@${own}`)
    )
      continue;
    const archive = vendorPath(specifier, sha);
    if (
      locked.specifier !== specifier ||
      vendorPath(version, sha) !== archive ||
      !lockedArchives.has(`${source}@${archive}`)
    ) {
      throw new ReleaseError(`${source} does not point to the same pinned tarball in package.json and pnpm-lock.yaml`);
    }
  }
}
