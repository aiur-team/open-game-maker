import { dirname } from 'node:path';

import { overlayFolder } from './outbox.js';

/** A game's own source, in a games repository, a one-game repository or an overlay fork. */
const GAME_SOURCE = /^(?:(?:games\/[^/]+|ogm)\/)?src\//u;

export const changedGameSource = (changed: string[]): string[] => changed.filter((path) => GAME_SOURCE.test(path));

/** Git names changes from the fork root, and an overlay's checks start in `ogm/` (#3676). */
export function repositoryFolder(folder: string): string {
  const overlay = overlayFolder(folder);
  return overlay ? dirname(overlay) : folder;
}

export function ticketLabels(body: string): Set<string> {
  return new Set(
    [...body.matchAll(/(?:^|\s)(lane:[a-z-]+|phase:[a-z-]+|design:[a-z0-9-]+)(?=\s|$)/gim)].map((match) =>
      match[1]!.toLowerCase(),
    ),
  );
}
