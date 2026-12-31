import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MANIFEST_FILE } from '@ogm/asset-cdn';
import { buildDir } from '@ogm/games-host/layout';

/** The verified manifest's sha256: publish writes the build's manifest key only after every object HEAD-checked. */
export function verifiedManifest(gamesRoot: string, gameId: string, buildId: string): string | null {
  try {
    const key = readFileSync(join(buildDir(gamesRoot, gameId, buildId), MANIFEST_FILE), 'utf8').trim();
    return /^[0-9a-f]{64}\.json$/u.test(key) ? key.slice(0, 64) : null;
  } catch {
    return null;
  }
}
