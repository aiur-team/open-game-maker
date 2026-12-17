import { createHash } from 'node:crypto';

/** Keep relative filenames, which can contain licence keys or download links, out of game repositories. */
export function inventoryPathHash(path: string): string {
  return createHash('sha256').update(path).digest('hex');
}
