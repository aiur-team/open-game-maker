import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Where a checked-out game keeps its package.json, and the folder of the lockfile that covers it. */
export function workingLayout(checkout: string, game: string): { folder: string; lockRoot: string } {
  if (game) return { folder: join(checkout, game), lockRoot: checkout };
  const own = existsSync(join(checkout, 'ogm', 'gm.manifest.json')) ? join(checkout, 'ogm') : checkout;
  return { folder: own, lockRoot: own };
}
