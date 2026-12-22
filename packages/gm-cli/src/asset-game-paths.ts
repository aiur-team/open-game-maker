import { basename, dirname, join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { workspaceRoot } from './outbox.js';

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
