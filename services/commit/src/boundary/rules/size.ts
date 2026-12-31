import { posix } from 'node:path';

import { LIBRARY_INVENTORY_FILE, MAX_LIBRARY_INVENTORY_BYTES } from '@ogm/asset-cards';

import { ogmMetadataPath } from '../overlay.js';
import { gameRelative } from '../game-relative.js';
import type { LockTransitionInput } from '../pinned-files.js';
import type { BoundaryReason, BoundaryRule } from '../types.js';
import { isVerifiedPinFile } from '../vendored-pins.js';

const MIB = 1024 * 1024;
const MAX_FILE_BYTES = 25 * MIB;
const MAX_DIFF_BYTES = 200 * MIB;
const MAX_VENDORED_BYTES = 64 * MIB;
const BINARY_EXTENSIONS = new Set([
  'glb',
  'gltf',
  'bin',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ktx2',
  'mp3',
  'ogg',
  'wav',
  'flac',
  'm4a',
  'aac',
  'json',
  'ico',
  'ttf',
  'otf',
  'woff',
  'woff2',
  /* Effekseer effects, which the SDK's VFX runtime loads (packages/sdk/src/vfx). */
  'efk',
]);

function reason(path: string | undefined, detail: string): BoundaryReason {
  return { code: 'size', ...(path === undefined ? {} : { path }), detail };
}

export const sizeRule: BoundaryRule = (input) => {
  const reasons: BoundaryReason[] = [];
  let totalBytes = 0;
  let vendoredBytes = 0;
  const vendoredPaths = new Set(
    (input.lockfile?.assets ?? [])
      .filter((entry) => (entry.source ?? 'vendored') === 'vendored')
      .flatMap((entry) => [entry.path, ...(entry.files ?? []).map((file) => file.path)])
      .map((path) => gameRelative(path, undefined)),
  );
  const counted = new Set<string>();
  for (const file of input.files) {
    if (file.status === 'removed') continue;
    totalBytes += file.bytes;
    const relative = gameRelative(file.path, input.gamePath);
    if (input.mode === 'tree' && vendoredPaths.has(relative) && !counted.has(relative)) {
      counted.add(relative);
      vendoredBytes += file.bytes;
    }
    const inventory =
      gameRelative(file.path, undefined) === ogmMetadataPath(input, LIBRARY_INVENTORY_FILE) &&
      !vendoredPaths.has(relative);
    const limit = inventory ? MAX_LIBRARY_INVENTORY_BYTES : MAX_FILE_BYTES;
    if (file.bytes > limit) {
      reasons.push(reason(file.path, `file is larger than ${limit / MIB} MiB`));
    }
    const extension = posix.extname(file.path).slice(1).toLocaleLowerCase();
    if (file.binary && !BINARY_EXTENSIONS.has(extension) && !isVerifiedPinFile(input, file)) {
      reasons.push(reason(file.path, 'file type not allowed in a game repository'));
    }
    if (
      input.visibility === 'public' &&
      (extension === 'map' || file.content?.includes('sourceMappingURL=') === true)
    ) {
      reasons.push(reason(file.path, 'source maps leak source on public repositories'));
    }
  }
  if (input.mode === 'diff' && totalBytes > MAX_DIFF_BYTES) {
    reasons.push(reason(undefined, 'pull request adds more than 200 MiB'));
  }
  for (const file of (input as LockTransitionInput).unchangedPinnedFiles ?? []) {
    if (file.bytes > MAX_FILE_BYTES) reasons.push(reason(file.path, 'file is larger than 25 MiB'));
  }
  const snapshotBytes = input.mode === 'tree' ? vendoredBytes : (input as LockTransitionInput).vendoredTotalBytes;
  if (snapshotBytes !== undefined && snapshotBytes > MAX_VENDORED_BYTES) {
    reasons.push(reason(undefined, 'vendored game assets exceed 64 MiB in total'));
  }
  return reasons;
};
