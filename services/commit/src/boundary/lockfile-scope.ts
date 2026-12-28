import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';

type MapValue = Record<string, unknown>;

function object(value: unknown): MapValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected mapping');
  return value as MapValue;
}

function dependencies(value: unknown): Array<[string, string]> {
  const entry = object(value);
  return ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((field) => {
    if (entry[field] === undefined) return [];
    return Object.entries(object(entry[field])).map(([name, reference]) => {
      const version = typeof reference === 'string' ? reference : object(reference).version;
      if (typeof version !== 'string') throw new Error('invalid dependency reference');
      return [name, version] as [string, string];
    });
  });
}

function reachable(importer: unknown, snapshots: MapValue): Set<string> {
  const found = new Set<string>();
  const queue = dependencies(importer);
  while (queue.length) {
    const [name, version] = queue.pop()!;
    if (version.startsWith('link:')) continue;
    const normal = `${name}@${version}`;
    const key = normal in snapshots ? normal : version;
    if (found.has(key)) continue;
    const snapshot = snapshots[key];
    if (snapshot === undefined) throw new Error('missing dependency snapshot');
    found.add(key);
    queue.push(...dependencies(snapshot));
  }
  return found;
}

/** A core bump moves the overrides that name the vendored archives. Every other shared field still has to match. */
function withoutCoreOverrides(rest: MapValue, isCore: (path: string) => boolean): MapValue {
  if (rest.overrides === undefined) return rest;
  const { overrides, ...others } = rest;
  const kept = Object.entries(object(overrides)).filter(
    ([, value]) => !(typeof value === 'string' && value.startsWith('file:') && isCore(value.slice('file:'.length))),
  );
  return kept.length ? { ...others, overrides: Object.fromEntries(kept) } : others;
}

const isCore = (path: string) => path.startsWith('vendor/core/');

/** Fail closed unless only the selected importer's graph and pnpm peer contexts can have changed. */
export function scopedLockfile(
  baseText: string,
  headText: string,
  gamePath: string,
  manifestText: string,
  pinnedArchives?: ReadonlyMap<string, unknown>,
): boolean {
  try {
    if (baseText.length > 2_000_000 || headText.length > 2_000_000) return false;
    const base = object(parse(baseText, { maxAliasCount: 0 }));
    const head = object(parse(headText, { maxAliasCount: 0 }));
    if (base.lockfileVersion !== '9.0' || head.lockfileVersion !== '9.0') return false;
    const {
      importers: beforeValue,
      packages: beforePackagesValue,
      snapshots: beforeSnapshotsValue,
      ...beforeRest
    } = base;
    const { importers: afterValue, packages: afterPackagesValue, snapshots: afterSnapshotsValue, ...afterRest } = head;
    const sameRest = pinnedArchives
      ? isDeepStrictEqual(
          withoutCoreOverrides(beforeRest, isCore),
          withoutCoreOverrides(afterRest, (path) => isCore(path) && pinnedArchives.has(path)),
        )
      : isDeepStrictEqual(beforeRest, afterRest);
    if (!sameRest) return false;
    const before = object(beforeValue),
      after = object(afterValue);
    if (!(gamePath in after)) return false;
    {
      const manifest = object(JSON.parse(manifestText) as unknown);
      const importer = object(after[gamePath]);
      const sections = ['dependencies', 'devDependencies', 'optionalDependencies'];
      const peers = manifest.peerDependencies === undefined ? {} : object(manifest.peerDependencies);
      const explicit = new Set(
        sections.flatMap((section) => Object.keys(manifest[section] === undefined ? {} : object(manifest[section]))),
      );
      const autoPeers = head.settings === undefined || object(head.settings).autoInstallPeers !== false;
      if (Object.keys(importer).some((key) => !sections.includes(key))) return false;
      for (const section of sections) {
        const declared = manifest[section] === undefined ? {} : object(manifest[section]);
        const locked = importer[section] === undefined ? {} : object(importer[section]);
        if (Object.keys(declared).some((name) => !(name in locked))) return false;
        for (const [name, raw] of Object.entries(locked)) {
          const specifier =
            declared[name] ??
            (section === 'dependencies' && autoPeers && !explicit.has(name) ? peers[name] : undefined);
          if (typeof specifier !== 'string') return false;
          const dependency = object(raw);
          if (!isDeepStrictEqual(Object.keys(dependency).sort(), ['specifier', 'version'])) return false;
          if (dependency.specifier !== specifier) return false;
        }
      }
    }
    const owners = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const owner of owners) {
      if (
        owner !== gamePath &&
        (!(owner in before) || !(owner in after) || !isDeepStrictEqual(before[owner], after[owner]))
      )
        return false;
    }
    // pnpm omits these maps entirely for an empty instance workspace.
    const oldPackages = object(beforePackagesValue === undefined ? {} : beforePackagesValue),
      packages = object(afterPackagesValue === undefined ? {} : afterPackagesValue);
    const oldSnapshots = object(beforeSnapshotsValue === undefined ? {} : beforeSnapshotsValue),
      snapshots = object(afterSnapshotsValue === undefined ? {} : afterSnapshotsValue);
    if ([oldPackages, packages, oldSnapshots, snapshots].some((entries) => Object.keys(entries).length > 20_000)) {
      return false;
    }
    const protectedPackages = new Set<string>();
    const protectedSnapshots = new Set<string>();
    for (const [owner, importer] of Object.entries(before)) {
      if (owner === gamePath) continue;
      for (const key of reachable(importer, oldSnapshots)) {
        protectedSnapshots.add(key);
        protectedPackages.add(key.replace(/\(.*/u, ''));
      }
    }
    for (const [key, value] of Object.entries(oldPackages)) {
      if (!(key in packages)) {
        if (protectedPackages.has(key)) return false;
      } else if (!isDeepStrictEqual(value, packages[key])) return false;
    }
    const selected = reachable(after[gamePath], snapshots);
    const selectedBase = new Set([...selected].map((key) => key.replace(/\(.*/u, '')));
    for (const key of protectedSnapshots) {
      if (!(key in snapshots) || !isDeepStrictEqual(oldSnapshots[key], snapshots[key])) return false;
    }
    for (const [key, value] of Object.entries(snapshots)) {
      if (key in oldSnapshots) {
        if (!isDeepStrictEqual(oldSnapshots[key], value)) return false;
      } else if (!selected.has(key)) return false;
    }
    if (Object.keys(packages).some((key) => !(key in oldPackages) && !selectedBase.has(key))) return false;
    return true;
  } catch {
    return false;
  }
}
