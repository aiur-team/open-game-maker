import { isAtlasSpriteId, isLibraryVendor } from '@ogm/asset-cards/lookup';
import { libraryHashStatus } from '@ogm/asset-cards';
import type { LockEntry } from '@ogm/contracts';

import { fileGranted, missingGrant } from '../file-grants.js';
import { gameRelative } from '../game-relative.js';
import { libraryCandidates } from '../library-candidates.js';
import type { BoundaryFile, BoundaryReason, BoundaryRule } from '../types.js';
import { isVerifiedPinFile } from '../vendored-pins.js';

/** Binaries above this size anywhere in the repo are treated as asset bytes (D-ASSETS-REFERENCE). */
export const MAX_UNVENDORED_BINARY_BYTES = 32 * 1024;

const RULE =
  'library pack assets stay on the host; game-owned assets need a vendored entry with a matching path and sha256';

function isAssetBytes(file: BoundaryFile, path: string): boolean {
  if (file.status === 'removed') return false;
  return path.startsWith('assets/') || (file.binary && file.bytes > MAX_UNVENDORED_BINARY_BYTES);
}

/** Every sha256 an entry pins: the primary file and its companion `files[]`. */
function entryShas(entry: LockEntry): string[] {
  return [entry.sha256, ...(entry.files ?? []).map((file) => file.sha256)];
}

function vendorable(entry: LockEntry): boolean {
  return entry.rights.redistribution === 'free';
}

/** Lock entries written before `source` existed already point at repo-owned bytes. */
export function isVendored(entry: LockEntry): boolean {
  return (entry.source ?? 'vendored') === 'vendored';
}

function checkedByRights(
  file: BoundaryFile,
  gamePath: string | undefined,
  path: string,
  rightsPaths: ReadonlySet<string>,
): boolean {
  const raw = file.path.replaceAll('\\', '/');
  const prefix = gamePath?.replaceAll('\\', '/').replace(/\/+$/, '') + '/';
  const relative = gamePath !== undefined && raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  return relative === path && relative.startsWith('assets/') && rightsPaths.has(relative);
}

function refusal(file: BoundaryFile, entries: LockEntry[], missing = ''): BoundaryReason {
  const reason = (detail: string): BoundaryReason => ({ code: 'rights', path: file.path, detail: detail + missing });
  const free = entries.find(vendorable);
  if (free !== undefined) {
    return reason(
      isVendored(free)
        ? `${free.id} does not lock this path; add the file to assets.lock.json`
        : isAtlasSpriteId(free.id)
          ? `${free.id} is a library asset; ${RULE}. Remove the copy and choose another asset`
          : `${free.id} is a library asset; ${RULE}. Remove the copy and reference it. Try: gm assets use ${free.id}`,
    );
  }
  const [restricted] = entries;
  if (restricted !== undefined) {
    return reason(
      `${restricted.id}: rights do not allow redistribution in the repo; ${RULE}. Try: remove the file, gm build assets resolves it`,
    );
  }
  return reason(`asset bytes are not in assets.lock.json; ${RULE}. Try: gm assets register`);
}

/**
 * Files under `assets/`, and large binaries elsewhere, must be listed as freely redistributable vendored assets.
 * Every changed pinned path must match its hash; legacy entries without `source` remain vendored.
 */
export const vendoredRule: BoundaryRule = (input) => {
  const bySha = new Map<string, LockEntry[]>();
  const vendoredPaths = new Set<string>();
  const rightsPaths = new Set<string>();
  const hashesByPath = new Map<string, Set<string>>();
  for (const entry of input.lockfile?.assets ?? []) {
    for (const sha of entryShas(entry)) {
      const entries = bySha.get(sha) ?? [];
      entries.push(entry);
      bySha.set(sha, entries);
    }
    if (isVendored(entry)) {
      for (const path of [entry.path, ...(entry.files ?? []).map((file) => file.path)]) {
        vendoredPaths.add(gameRelative(path, undefined));
        rightsPaths.add(path.replaceAll('\\', '/'));
      }
      for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
        const path = gameRelative(file.path, undefined);
        const hashes = hashesByPath.get(path) ?? new Set<string>();
        hashes.add(file.sha256);
        hashesByPath.set(path, hashes);
      }
    }
  }

  const reasons: BoundaryReason[] = [];
  if (input.requireLibraryVerification && input.inventoryFailure) {
    reasons.push({ code: 'rights', path: 'assets.inventory.json', detail: input.inventoryFailure });
  }
  for (const file of input.requireLibraryVerification ? libraryCandidates(input) : []) {
    const status = libraryHashStatus(input.libraryVerification, file.sha256, file.id, file.bytes);
    if (status === 'library' && !fileGranted(input, 'library-copy', file)) {
      const missing = missingGrant(input, 'library-copy');
      reasons.push({ code: 'rights', path: file.path, detail: `library asset bytes must be referenced${missing}` });
    } else if (status === 'unverified') {
      reasons.push({ code: 'rights', path: file.path, detail: 'asset library verification is unavailable' });
    }
  }
  for (const file of input.files) {
    const path = gameRelative(file.path, input.gamePath);
    const asset = isAssetBytes(file, path) && !isVerifiedPinFile(input, file);
    if (!asset && !vendoredPaths.has(path)) continue;
    if (file.status === 'removed') {
      reasons.push({ code: 'rights', path: file.path, detail: 'locked asset file is missing' });
      continue;
    }
    if (vendoredPaths.has(path) && file.mode === '120000') {
      reasons.push({ code: 'rights', path: file.path, detail: 'vendored asset cannot be a symbolic link' });
      continue;
    }
    if ((hashesByPath.get(path)?.size ?? 0) > 1) {
      reasons.push({ code: 'rights', path: file.path, detail: 'asset path has conflicting sha256 pins' });
      continue;
    }
    const entries = bySha.get(file.sha256) ?? [];
    const library = entries.find((entry) => entry.source === 'library');
    if (library && !fileGranted(input, 'library-copy', file)) {
      reasons.push(refusal(file, [library], missingGrant(input, 'library-copy')));
      continue;
    }
    const restrictedBlob = entries.find((entry) => entry.source === 'blob' && !vendorable(entry));
    if (restrictedBlob) {
      reasons.push(refusal(file, [restrictedBlob]));
      continue;
    }
    const matching = entries.filter(
      (entry) =>
        isVendored(entry) &&
        [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])].some(
          (locked) => gameRelative(locked.path, undefined) === path && locked.sha256 === file.sha256,
        ),
    );
    const restricted = matching.find((entry) => !vendorable(entry));
    if (restricted && !fileGranted(input, 'private-rights', file)) {
      reasons.push(refusal(file, [restricted], missingGrant(input, 'private-rights')));
    } else if (matching.some((entry) => isLibraryVendor(entry.id))) {
      reasons.push({ code: 'rights', path: file.path, detail: 'library assets must be referenced, not vendored' });
    } else if (matching.length > 0) continue;
    else if (entries.length > 0 || !checkedByRights(file, input.gamePath, path, rightsPaths)) {
      reasons.push(refusal(file, entries));
    }
  }
  return reasons;
};
