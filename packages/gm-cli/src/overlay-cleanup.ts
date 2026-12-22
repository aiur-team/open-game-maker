import { assertForkBuildOutput } from './fork-build.js';

/** A failed overlay build may have substituted the package or a parent of its temporary output. */
export function overlayCleanupSafe(repository: string, game: string, directory: string): boolean {
  try {
    assertForkBuildOutput(repository, game);
    assertForkBuildOutput(game, directory);
    return true;
  } catch {
    return false;
  }
}
