import { isLibraryVendor } from '@ogm/asset-cards/lookup';
import type { LockEntry } from '@ogm/contracts';

import { gameRelative } from '../game-relative.js';
import type { LockTransitionInput } from '../pinned-files.js';
import type { BoundaryFile, BoundaryReason, BoundaryRule } from '../types.js';

const redistribution = ['none', 'in-build', 'free'] as const;

function files(entry: LockEntry) {
  return [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];
}

function inRepo(entry: LockEntry): boolean {
  return (entry.source ?? 'vendored') === 'vendored';
}

function rightsEscalate(before: LockEntry, after: LockEntry): boolean {
  return (
    (before.rights.audience === 'private' && after.rights.audience === 'public') ||
    redistribution.indexOf(after.rights.redistribution) > redistribution.indexOf(before.rights.redistribution) ||
    after.rights.uses.some((use) => !before.rights.uses.includes(use)) ||
    (before.rights.attribution !== null && before.rights.attribution !== after.rights.attribution)
  );
}

function escalates(before: LockEntry, after: LockEntry): boolean {
  return (
    (before.source === 'library' && inRepo(after)) || before.license !== after.license || rightsEscalate(before, after)
  );
}

function changedFiles(input: Parameters<BoundaryRule>[0]): Map<string, BoundaryFile> {
  return new Map(input.files.map((file) => [gameRelative(file.path, input.gamePath), file]));
}

function entriesByHash(assets: LockEntry[]): Map<string, LockEntry[]> {
  const byHash = new Map<string, LockEntry[]>();
  for (const entry of assets) {
    for (const file of files(entry)) {
      const entries = byHash.get(file.sha256) ?? [];
      entries.push(entry);
      byHash.set(file.sha256, entries);
    }
  }
  return byHash;
}

function retainedPins(
  before: LockEntry[],
  changed: Map<string, BoundaryFile>,
  nextPaths: Map<string, Set<string>>,
): BoundaryReason[] {
  const reasons: BoundaryReason[] = [];
  for (const entry of before.filter(inRepo)) {
    for (const file of files(entry)) {
      const path = gameRelative(file.path, undefined);
      const change = changed.get(path);
      if (change?.status === 'removed') continue;
      const expected = change?.sha256 ?? file.sha256;
      if (!nextPaths.get(path)?.has(expected)) {
        reasons.push({
          code: 'rights',
          path: change?.path ?? path,
          detail: `${entry.id}: retain a matching asset lock entry`,
        });
      }
    }
  }
  return reasons;
}

/** Current-lock source rights also apply when checking a complete release tree. */
export const derivativeRightsRule: BoundaryRule = (input) => {
  const assets = input.lockfile?.assets ?? [];
  const byId = new Map(assets.map((entry) => [entry.id, entry]));
  const reasons: BoundaryReason[] = [];
  for (const entry of assets.filter(inRepo)) {
    for (const sourceId of entry.derived_from ?? []) {
      const source = byId.get(sourceId);
      if (source && rightsEscalate(source, entry)) {
        reasons.push({ code: 'rights', path: entry.path, detail: `${entry.id}: derivative exceeds source rights` });
      }
    }
  }
  return reasons;
};

/** A head lock may add game-owned bytes but cannot grant itself new rights to an existing asset. */
export const lockTransitionRule: BoundaryRule = (input) => {
  const transition = input as LockTransitionInput;
  const reasons: BoundaryReason[] = (transition.invalidPinnedPaths ?? []).map((path) => ({
    code: 'rights',
    path,
    detail: 'vendored asset must be a regular file',
  }));
  if (!('baseLockfile' in transition)) return reasons;
  const before = transition.baseLockfile?.assets ?? [];
  const after = input.lockfile?.assets ?? [];
  const previousById = new Map(before.map((entry) => [entry.id, entry]));
  const previousByHash = entriesByHash(before);
  const nextPaths = new Map<string, Set<string>>();
  const changed = changedFiles(input);
  const unchanged = new Map((transition.unchangedPinnedFiles ?? []).map((file) => [file.path, file.sha256]));
  const oldPins = new Set(
    before
      .filter(inRepo)
      .flatMap(files)
      .map((file) => `${gameRelative(file.path, undefined)}\0${file.sha256}`),
  );
  const libraryHashes = new Set(
    [...before, ...after]
      .filter((entry) => entry.source === 'library')
      .flatMap((entry) => files(entry).map((file) => file.sha256)),
  );
  const restrictedHashes = new Set(
    [...before, ...after]
      .filter((entry) => entry.source === 'blob' && entry.rights.redistribution !== 'free')
      .flatMap((entry) => files(entry).map((file) => file.sha256)),
  );
  for (const entry of after) {
    const old = previousById.get(entry.id);
    if (old && inRepo(entry) && escalates(old, entry)) {
      reasons.push({
        code: 'rights',
        path: entry.path,
        detail: `${entry.id}: lock change expands existing asset rights`,
      });
    }
    if (!inRepo(entry)) continue;
    if (entry.rights.redistribution !== 'free') {
      reasons.push({ code: 'rights', path: entry.path, detail: `${entry.id}: repo files require free redistribution` });
    }
    for (const sourceId of entry.derived_from ?? []) {
      const source = previousById.get(sourceId);
      if (source && rightsEscalate(source, entry)) {
        reasons.push({ code: 'rights', path: entry.path, detail: `${entry.id}: derivative exceeds source rights` });
      }
    }
    if (isLibraryVendor(entry.id) && (!old || !inRepo(old))) {
      reasons.push({ code: 'rights', path: entry.path, detail: `${entry.id}: library assets must be referenced` });
    }
    for (const file of files(entry)) {
      const path = gameRelative(file.path, undefined);
      if (!oldPins.has(`${path}\0${file.sha256}`)) {
        const change = changed.get(path);
        const actual =
          change === undefined ? unchanged.get(path) : change.status === 'removed' ? undefined : change.sha256;
        if (actual !== file.sha256) {
          reasons.push({
            code: 'rights',
            path: file.path,
            detail: `${entry.id}: locked asset is missing or has the wrong sha256`,
          });
        }
      }
      const hashes = nextPaths.get(path) ?? new Set<string>();
      if (hashes.size > 0 && !hashes.has(file.sha256)) {
        reasons.push({ code: 'rights', path: file.path, detail: 'asset path has conflicting sha256 pins' });
      }
      hashes.add(file.sha256);
      nextPaths.set(path, hashes);
      if (libraryHashes.has(file.sha256)) {
        reasons.push({
          code: 'rights',
          path: file.path,
          detail: `${entry.id}: library asset bytes must be referenced`,
        });
      } else if (restrictedHashes.has(file.sha256)) {
        reasons.push({ code: 'rights', path: file.path, detail: `${entry.id}: bytes match a restricted blob` });
      } else if (previousByHash.get(file.sha256)?.some((old) => old.id !== entry.id && escalates(old, entry))) {
        reasons.push({
          code: 'rights',
          path: file.path,
          detail: `${entry.id}: lock change expands existing asset rights for these bytes`,
        });
      }
    }
  }

  return [...reasons, ...retainedPins(before, changed, nextPaths)];
};
