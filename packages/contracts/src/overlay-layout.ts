import { lstatSync } from 'node:fs';
import { join } from 'node:path';

export class OverlayLayoutError extends Error {}

function inspect(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

/** The overlay is a fixed metadata location inside a repository-owned root game. */
export function overlayDirectory(root: string): string | null {
  const directory = join(root, 'ogm');
  const info = inspect(directory);
  if (!info) return null;
  if (info.isSymbolicLink()) throw new OverlayLayoutError('ogm must be a real directory');
  if (!info.isDirectory()) return null;
  const manifest = inspect(join(directory, 'gm.manifest.json'));
  if (!manifest) return null;
  if (!manifest.isFile()) throw new OverlayLayoutError('ogm/gm.manifest.json must be a regular file');
  if (inspect(join(root, 'gm.manifest.json')) || inspect(join(root, '.ogm-build.json')))
    throw new OverlayLayoutError('ambiguous standalone layout: both root and ogm game metadata exist');
  return directory;
}
