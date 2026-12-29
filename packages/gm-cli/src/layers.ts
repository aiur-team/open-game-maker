import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { UsageError, type GmContext } from './command.js';
import { workspaceRoot } from './outbox.js';

/** Where skills and preferences come from, in the order they load. A later layer adds to the ones before it. */
export type Layer = 'core' | 'instance' | 'game';

const HINT = 'set OGM_SHARED_DIR to a checkout of its main, or leave it out';

/** `OGM_SHARED_DIR`: the host's checkout of the instance's shared repository; null when unset. */
export const sharedDirectory = (ctx: GmContext): string | null =>
  ctx.env?.OGM_SHARED_DIR ? resolve(ctx.cwd, ctx.env.OGM_SHARED_DIR) : null;

/** A folder in the host's checkout of the instance's shared repository; null without a checkout or without the folder. */
export function sharedFolder(ctx: GmContext, name: 'skills' | 'preferences'): string | null {
  const checkout = sharedDirectory(ctx);
  if (!checkout) return null;
  if (!statSync(checkout, { throwIfNoEntry: false })?.isDirectory())
    throw new UsageError(`no checkout of the instance's shared repository at ${checkout}`, HINT);
  const folder = join(checkout, name);
  const found = lstatSync(folder, { throwIfNoEntry: false });
  if (found && !found.isDirectory()) throw new UsageError(`${folder} is not a folder`, HINT);
  return found ? folder : null;
}

export const isGame = (folder: string) =>
  ['gm.manifest.json', 'gm.lock.json'].some((name) => existsSync(join(folder, name)));

/** The game that holds `cwd`, or null anywhere else, such as a core checkout. A new game has only its creation lock. */
export function enclosingGame(cwd: string): string | null {
  const start = realpathSync(cwd);
  let root: string;
  try {
    root = realpathSync(workspaceRoot(start, {}));
  } catch {
    /* Outside a repository only the current folder can be the game. */
    return isGame(start) ? start : null;
  }
  try {
    const overlay = overlayDirectory(root);
    if (overlay) return overlay;
  } catch {
    /* An unclear layout is for `gm check` to report; reading skills and preferences works in every folder. */
  }
  for (let folder = start; ; folder = dirname(folder)) {
    if (isGame(folder)) return folder;
    if (folder === root || dirname(folder) === folder) return null;
  }
}
