import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, parseDocument, stringify } from 'yaml';

type ObjectMap = Record<string, unknown>;
const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
type Section = (typeof SECTIONS)[number];
type Dependency = { name: string; section: Section; specifier: string; base: string };

export class MissingInstanceResolutionError extends Error {}

function object(value: unknown): ObjectMap {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected lockfile mapping');
  return value as ObjectMap;
}

function optionalObject(value: unknown): ObjectMap {
  return value === undefined ? {} : object(value);
}

function lockDocument(text: string) {
  const document = parseDocument(text);
  if (document.errors.length) throw new Error('invalid instance pnpm lockfile');
  const lock = object(document.toJS({ maxAliasCount: 0 }));
  if (lock.lockfileVersion !== '9.0') throw new Error('unsupported instance pnpm lockfile version');
  return {
    importers: object(lock.importers),
    packages: optionalObject(lock.packages),
    snapshots: optionalObject(lock.snapshots),
    lock,
  };
}

export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-zA-Z.+-]+)?$/u;
export const VENDOR_ARCHIVE = /^vendor\/core\/[a-f0-9]{12}\/[a-z0-9][a-z0-9._-]*\.tgz$/u;

function dependencies(packageJson: string): Dependency[] {
  const manifest = object(JSON.parse(packageJson) as unknown);
  if (Object.keys(optionalObject(manifest.peerDependencies)).length) {
    throw new Error('game template peer dependencies require an explicit lockfile resolution');
  }
  const declared = SECTIONS.flatMap((section) =>
    Object.entries(optionalObject(manifest[section])).map(([name, specifier]) => {
      if (typeof specifier !== 'string') throw new Error(`invalid template dependency ${name}`);
      const file = specifier.startsWith('file:../../') ? specifier.slice('file:../../'.length) : undefined;
      if (!EXACT_VERSION.test(specifier) && !(file && VENDOR_ARCHIVE.test(file))) {
        throw new Error(`unsupported instance template dependency ${name}`);
      }
      return { name, section, specifier, base: file ? `file:${file}` : specifier };
    }),
  );
  if (new Set(declared.map((dep) => dep.name)).size !== declared.length) {
    throw new Error('duplicate template dependencies');
  }
  return declared;
}

function exactImporter(declared: Dependency[], value: unknown, lock: ReturnType<typeof lockDocument>): boolean {
  const importer = object(value);
  if (Object.keys(importer).some((section) => !SECTIONS.includes(section as Section))) return false;
  return SECTIONS.every((section) => {
    const entries = optionalObject(importer[section]);
    const dependencies = declared.filter((dep) => dep.section === section);
    return (
      Object.keys(entries).length === dependencies.length &&
      dependencies.every((dep) => {
        if (!Object.hasOwn(entries, dep.name)) return false;
        const ref = object(entries[dep.name]);
        if (
          ref.specifier !== dep.specifier ||
          typeof ref.version !== 'string' ||
          !(ref.version === dep.base || ref.version.startsWith(`${dep.base}(`))
        )
          return false;
        return (
          Object.hasOwn(lock.packages, `${dep.name}@${dep.base}`) &&
          Object.hasOwn(lock.snapshots, `${dep.name}@${ref.version}`)
        );
      })
    );
  });
}

function assertNewImporter(lock: ReturnType<typeof lockDocument>, folder: string): void {
  if (!/^games\/[a-z0-9][a-z0-9-]*$/u.test(folder)) throw new Error('invalid game importer path');
  if (Object.hasOwn(lock.importers, folder)) throw new Error('game importer already exists');
}

// Only add bytes to the existing mapping. Re-serializing the whole lock can change unrelated
// formatting and make concurrent game or core updates conflict.
function insertEntries(text: string, field: string, entries: ObjectMap): string {
  if (!Object.keys(entries).length) return text;
  const document = parseDocument(text);
  const mapping = document.get(field, true);
  if (mapping === undefined) {
    return `${text.trimEnd()}\n\n${stringify({ [field]: entries }, { lineWidth: 0, singleQuote: true })}`;
  }
  if (!isMap(mapping) || !mapping.range) throw new Error(`invalid lockfile ${field} mapping`);
  if (mapping.flow) {
    if (mapping.items.length) throw new Error(`unsupported flow lockfile ${field} mapping`);
    const block = stringify(entries, { lineWidth: 0, singleQuote: true }).trimEnd().replace(/^/gmu, '  ');
    const [start, end] = mapping.range;
    return `${text.slice(0, start).trimEnd()}\n${block}${text.slice(end)}`;
  }
  // Insert in key order where possible, leaving retained, out-of-order snapshots untouched.
  const insertions = new Map<number, string>();
  for (const [key, value] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))) {
    const next = mapping.items.find(
      (item) => isScalar(item.key) && typeof item.key.value === 'string' && item.key.value.localeCompare(key) > 0,
    );
    const offset =
      next && isScalar(next.key) && next.key.range
        ? text.lastIndexOf('\n', next.key.range[0] - 1) + 1
        : mapping.range[1];
    const block = stringify({ [key]: value }, { lineWidth: 0, singleQuote: true })
      .trimEnd()
      .replace(/^/gmu, '  ');
    const prefix = next ? '' : '\n';
    const addition = insertions.get(offset) ?? prefix;
    insertions.set(offset, `${addition}${block}\n${next ? '\n' : ''}`);
  }
  for (const [offset, addition] of [...insertions].sort(([a], [b]) => b - a)) {
    text = text.slice(0, offset) + addition + text.slice(offset);
  }
  return text;
}

/** Reuse exact, compatible resolutions already in the instance; never guess a missing version. */
export function addInstanceLockImporter(lockfile: string, folder: string, packageJson: string): string {
  const lock = lockDocument(lockfile);
  assertNewImporter(lock, folder);
  const declared = dependencies(packageJson);
  // A complete existing importer already has the correct peer-qualified versions for this
  // dependency set. Partial matches could mix incompatible SDK, Vitest and Vite contexts.
  const importer = Object.values(lock.importers).find((value) => exactImporter(declared, value, lock));
  if (importer === undefined)
    throw new MissingInstanceResolutionError('no matching game dependency importer in the instance lockfile');
  reachable(importer, lock.snapshots);
  return insertEntries(lockfile, 'importers', { [folder]: importer });
}

/** Give a copied game its original's importer as it is, whatever it depends on; null when the original has none. */
export function copyInstanceLockImporter(lockfile: string, from: string, folder: string): string | null {
  const lock = lockDocument(lockfile);
  if (!Object.hasOwn(lock.importers, from)) return null;
  assertNewImporter(lock, folder);
  return insertEntries(lockfile, 'importers', { [folder]: lock.importers[from] });
}

function reachable(importer: unknown, snapshots: ObjectMap): Set<string> {
  const pending = [importer];
  const found = new Set<string>();
  while (pending.length) {
    const current = object(pending.pop());
    for (const field of SECTIONS) {
      for (const [name, entry] of Object.entries(optionalObject(current[field]))) {
        const version = typeof entry === 'string' ? entry : object(entry).version;
        if (typeof version !== 'string') throw new Error('invalid resolved dependency version');
        const key = Object.hasOwn(snapshots, `${name}@${version}`) ? `${name}@${version}` : version;
        if (found.has(key)) continue;
        if (!Object.hasOwn(snapshots, key)) throw new Error('missing resolved dependency snapshot');
        found.add(key);
        pending.push(snapshots[key]);
      }
    }
  }
  return found;
}

function newEntries(
  keys: Iterable<string>,
  before: ObjectMap,
  after: ObjectMap,
  allowExistingRequired = false,
): ObjectMap {
  const added: ObjectMap = {};
  for (const key of keys) {
    if (!Object.hasOwn(after, key)) throw new Error('missing generated lockfile entry');
    if (!Object.hasOwn(before, key)) added[key] = after[key];
    else if (!isDeepStrictEqual(before[key], after[key])) {
      // In the scratch workspace some packages are reachable only through optional dependencies,
      // while the real workspace already installs them unconditionally. Keep that stronger requirement.
      const { optional, ...rest } = object(after[key]);
      if (!allowExistingRequired || optional !== true || !isDeepStrictEqual(before[key], rest)) {
        throw new Error('new resolution conflicts with an existing lockfile entry');
      }
    }
  }
  return added;
}

/** Merge only the new importer's reachable graph from a lock generated by pnpm. */
export function mergeInstanceLockImporter(
  lockfile: string,
  resolved: string,
  folder: string,
  packageJson: string,
): string {
  // Validate the generated package sources as well as the seed. Transitive dependencies from an archive
  // must not introduce an arbitrary URL or non-core filesystem path into the instance's shared lock.
  instanceLockSettings(resolved);
  const base = lockDocument(lockfile);
  const next = lockDocument(resolved);
  assertNewImporter(base, folder);
  const importer = object(next.importers[folder]);
  if (!exactImporter(dependencies(packageJson), importer, next)) {
    throw new Error('pnpm produced an incompatible template dependency importer');
  }
  if (
    !isDeepStrictEqual(optionalObject(base.lock.settings), optionalObject(next.lock.settings)) ||
    !isDeepStrictEqual(optionalObject(base.lock.overrides), optionalObject(next.lock.overrides))
  ) {
    throw new Error('pnpm changed instance lockfile configuration');
  }
  const snapshots = reachable(importer, next.snapshots);
  const packages = new Set([...snapshots].map((key) => key.split('(')[0]!));
  let merged = insertEntries(lockfile, 'importers', { [folder]: importer });
  merged = insertEntries(merged, 'packages', newEntries(packages, base.packages, next.packages));
  return insertEntries(merged, 'snapshots', newEntries(snapshots, base.snapshots, next.snapshots, true));
}

/** Use only the manifest's validated dependency declarations in the scratch workspace. */
export function instanceResolutionManifest(packageJson: string): ObjectMap {
  const manifest: ObjectMap = { name: 'ogm-new-game', version: '0.0.0', private: true };
  const declared = dependencies(packageJson);
  for (const section of SECTIONS) {
    const entries = declared.filter((dep) => dep.section === section).map((dep) => [dep.name, dep.specifier]);
    if (entries.length) manifest[section] = Object.fromEntries(entries);
  }
  return manifest;
}

export function instanceLockSettings(lockfile: string): { settings: ObjectMap; overrides: ObjectMap } {
  const { lock, packages } = lockDocument(lockfile);
  if (
    Object.keys(lock).some(
      (field) => !['lockfileVersion', 'settings', 'overrides', 'importers', 'packages', 'snapshots'].includes(field),
    )
  ) {
    throw new Error('unsupported lockfile configuration for template dependency resolution');
  }
  const settings = optionalObject(lock.settings);
  const overrides = optionalObject(lock.overrides);
  // pnpm uses these existing resolutions to keep transitive versions pinned. Only npm registry
  // packages and tracked immutable core archives can be resolved from the seed.
  for (const metadata of Object.values(packages)) {
    const resolution = optionalObject(object(metadata).resolution);
    const tarball = resolution.tarball;
    if (
      Object.keys(resolution).some((field) => !['integrity', 'tarball'].includes(field)) ||
      (tarball !== undefined &&
        (typeof tarball !== 'string' ||
          (!(tarball.startsWith('file:') && VENDOR_ARCHIVE.test(tarball.slice(5))) &&
            !/^https:\/\/registry\.npmjs\.org\/[^\s]+$/u.test(tarball))))
    )
      throw new Error('unsupported existing lockfile package resolution');
  }
  // Current instance repositories pin internal core dependencies by version to tracked archives.
  // A scratch resolver must not follow arbitrary filesystem paths, Git URLs or private registries.
  for (const [key, value] of Object.entries(overrides)) {
    const version = key.slice(key.lastIndexOf('@') + 1);
    if (
      !EXACT_VERSION.test(version) ||
      typeof value !== 'string' ||
      !(EXACT_VERSION.test(value) || (value.startsWith('file:') && VENDOR_ARCHIVE.test(value.slice(5))))
    ) {
      throw new Error('unsupported instance override for template dependency resolution');
    }
  }
  if (
    Object.entries(settings).some(
      ([key, value]) => !['autoInstallPeers', 'excludeLinksFromLockfile'].includes(key) || typeof value !== 'boolean',
    )
  )
    throw new Error('unsupported lockfile settings for template dependency resolution');
  return { settings, overrides };
}
