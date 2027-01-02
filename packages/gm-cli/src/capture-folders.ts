import { dirname, resolve } from 'node:path';

import { overlayFolder } from './outbox.js';

/**
 * Where a command that serves `./dist` works. An overlay fork has one game, in `ogm/`, wherever the command starts. Its
 * default output goes there too, typed or not, because our ignore file covers it there; any other path stays relative to
 * the caller.
 * The host reads queued captures at the workspace root only, so an overlay leaves them at the fork root.
 */
export function captureFolders(
  cwd: string,
  out: string,
  defaultOut: string,
): { folder: string; workspace: string; out: string } {
  const overlay = overlayFolder(cwd);
  return {
    folder: overlay ?? cwd,
    workspace: overlay ? dirname(overlay) : cwd,
    out: inGame(cwd, overlay, out, defaultOut),
  };
}

/** A folder of the game, such as its build: in `ogm/` when it is the default one, else where the caller says. */
export function gameFolder(cwd: string, path: string, defaultPath: string): string {
  return inGame(cwd, overlayFolder(cwd), path, defaultPath);
}

function inGame(cwd: string, overlay: string | null, path: string, defaultPath: string): string {
  return resolve(overlay && resolve(cwd, path) === resolve(cwd, defaultPath) ? overlay : cwd, path);
}
