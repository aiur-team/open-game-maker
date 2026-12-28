import { basename, dirname, join, resolve } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { overlayFolder, workspaceRoot } from './outbox.js';

/** Assets in an overlay are locked relative to the fork root, while generated files live by its package. */
export function assetGamePaths(cwd: string): { metadata: string; files: string } {
  const directory = resolve(cwd);
  const ordinary = { metadata: directory, files: directory };
  const root = overlayDirectory(directory) ? directory : dirname(directory);
  const overlay =
    root === directory ? join(root, 'ogm') : basename(directory) === 'ogm' ? overlayDirectory(root) : null;
  if (!overlay) return ordinary;
  try {
    if (workspaceRoot(directory, {}) !== root) return ordinary;
  } catch {
    // The offline build sandbox hides Git metadata. Its generated pin declares the overlay explicitly.
    try {
      const pin = JSON.parse(readFileSync(join(overlay, 'source.json'), 'utf8')) as { ogmDir?: string };
      if (pin.ogmDir !== 'ogm') return ordinary;
    } catch {
      return ordinary;
    }
  }
  return { metadata: overlay, files: root };
}

/**
 * `assetGamePaths` for a command a person or agent starts from any folder of an overlay fork. `from` is what a typed path
 * is relative to, and `prefix` leads the lock paths of OGM's own files. In any other layout both folders are `cwd`.
 */
export function assetFolders(cwd: string): { metadata: string; files: string; from: string; prefix: '' | 'ogm/' } {
  const overlay = overlayFolder(cwd);
  const paths = assetGamePaths(overlay ?? cwd);
  const prefix = paths.files === paths.metadata ? '' : 'ogm/';
  /* Git names the fork by its real path, so the caller's folder must be named the same way to compare them. */
  return { ...paths, from: prefix ? realpathSync(cwd) : cwd, prefix };
}
