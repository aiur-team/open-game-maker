import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

/** A repository's named exceptions to its game checks, in the game's folder or any folder above it up to the root. */
export const EXCEPTIONS_FILE = 'gm-check-exceptions.json';

/**
 * Why this game's shared button places are known and allowed for now, or undefined. An exception names the game, the
 * check and a reason; `gm check controls` still prints each shared place it covers.
 */
export function knownSharedPlaces(game: string): string | undefined {
  const name = basename(resolve(game));
  for (let dir = resolve(game); ; dir = dirname(dir)) {
    const file = join(dir, EXCEPTIONS_FILE);
    if (existsSync(file)) {
      const { exceptions } = JSON.parse(readFileSync(file, 'utf8')) as { exceptions?: unknown };
      if (!Array.isArray(exceptions)) throw new Error(`${file}: "exceptions" must be a list`);
      const found = (exceptions as Record<string, unknown>[]).find(
        (entry) => entry.game === name && entry.check === 'controls.shared-places',
      );
      if (found && (typeof found.reason !== 'string' || !found.reason.trim()))
        throw new Error(`${file}: the exception for ${name} needs a reason`);
      return found?.reason as string | undefined;
    }
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) return undefined;
  }
}
