import { realpathSync } from 'node:fs';
import { basename, join } from 'node:path';

/** An index part in a set that is still being built (`staged` is its folder), or else the live one. */
export function indexFile(root: string, path: string, staged?: string): string {
  return staged ? join(staged, basename(path)) : join(root, path);
}

/** The file behind a live index part, so a part replaced on its own keeps the links that switch the set. */
export function writableIndexFile(root: string, path: string, staged?: string): string {
  const file = indexFile(root, path, staged);
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}
