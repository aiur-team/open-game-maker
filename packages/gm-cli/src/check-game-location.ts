import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { gameDir, hasRootGame, rethrowAmbiguousGame, workspaceRoot } from './outbox.js';
import { refuseSharedLinks } from './shared-links.js';

export function checkGameLocation(cwd: string): { checkDir: string; game: string; standalone: boolean } {
  try {
    const root = workspaceRoot(cwd, {});
    const game = gameDir(cwd, root);
    const overlay = game === root ? overlayDirectory(root) : null;
    if (overlay) return { checkDir: overlay, game: overlay, standalone: true };
    const standalone = game === root && existsSync(join(root, 'package.json')) && hasRootGame(root);
    return { checkDir: standalone ? root : cwd, game, standalone };
  } catch (error) {
    rethrowAmbiguousGame(error);
    let dir = resolve(cwd);
    while (true) {
      let hasGit: boolean;
      try {
        const dotGit = join(dir, '.git');
        // A sandbox can mount an empty .git placeholder above a directory with no repository.
        hasGit = !lstatSync(dotGit).isDirectory() || readdirSync(dotGit).length > 0;
      } catch (inspection) {
        if ((inspection as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        hasGit = false;
      }
      if (hasGit) throw error;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return { checkDir: cwd, game: cwd, standalone: false };
}

/** The same, for a check that vouches for what the game pins. */
export function pinnedGameLocation(cwd: string): ReturnType<typeof checkGameLocation> {
  const location = checkGameLocation(cwd);
  refuseSharedLinks(cwd);
  return location;
}
