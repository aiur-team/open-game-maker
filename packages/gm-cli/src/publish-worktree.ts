import { existsSync } from 'node:fs';

import { sparsePaths } from '@ogm/game-repo-template';

import { UsageError } from './command.js';
import { refuseSharedLinks } from './shared-links.js';

export function assertPublishCheckout(checkout: string): void {
  if (!existsSync(checkout)) throw new UsageError(`checkout not found: ${checkout}`, 'pass --checkout <path>');
  refuseSharedLinks(checkout);
}

/** The instance marker opts a repository into the same game scope used by its builder daemons. */
export function publishSparsePaths(
  repoPath: string,
  slug: string,
  rootPackage: string,
  gameNames: readonly string[],
  /** For code from outside: nothing of the other games. */
  closed = false,
): string[] | null {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || repoPath !== `games/${slug}`) return null;
  if (!gameNames.includes(slug) || gameNames.some((name) => !/^[a-z0-9][a-z0-9-]*$/.test(name))) return null;
  try {
    const pkg = JSON.parse(rootPackage) as { gameMaker?: { instance?: unknown } };
    if (pkg.gameMaker?.instance !== true) return null;
  } catch {
    return null;
  }
  // The used-in index scans every game's sources and root metadata, even though only one game is built.
  return [
    ...sparsePaths(slug),
    'vendor',
    // Games' tests import the repository's shared helpers, and the build type-checks those tests.
    'scripts',
    `docs/${slug}`,
    ...(closed ? [] : gameNames).flatMap((name) => [`games/${name}/src`, `games/${name}/.gm`]),
  ];
}
