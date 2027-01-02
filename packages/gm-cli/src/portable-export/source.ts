import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { assetGamePaths } from '../asset-game-paths.js';
import { assertNoSymlinks } from '../commands/build/assets/files.js';
import { readLock } from '../lock.js';

const ignoredDirectories = new Set(['.git', '.gm', 'assets-local', 'dist', 'export', 'node_modules']);

export function childPath(root: string, path: string) {
  const candidate = resolve(root, path);
  const local = relative(root, candidate);
  if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local) || isAbsolute(path)) {
    throw new Error(`Portable source must be inside the game: ${path}`);
  }
  return candidate;
}

export async function maybeRead(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

/** Copies the game's source without its built files, secrets and folders of tools. */
export async function privateGameSource(cwd: string, temporary: string) {
  const { metadata, files } = assetGamePaths(cwd);
  const overlay = files !== metadata;
  const copy = join(temporary, 'source');
  const game = overlay ? join(copy, 'ogm') : copy;
  await mkdir(game, { recursive: true });
  if (overlay) {
    // The lock names files from the fork root, upstream's own among them. The copy keeps that layout (#3676).
    for (const entry of (await readLock(cwd))?.assets ?? []) {
      if (entry.source !== 'vendored') continue;
      for (const { path } of [entry, ...(entry.files ?? [])]) {
        if (path.startsWith('ogm/')) continue;
        const original = childPath(files, path);
        await assertNoSymlinks(files, original);
        if (existsSync(original)) await cp(original, childPath(copy, path));
      }
    }
  }
  // TMPDIR can be below the gamebuilder checkout. Each source entry is copied independently.
  const ownTemporary = relative(cwd, temporary).split(sep)[0];
  for (const entry of await readdir(cwd, { withFileTypes: true })) {
    if (ignoredDirectories.has(entry.name) || entry.name === ownTemporary || entry.name.startsWith('.env')) continue;
    await cp(join(cwd, entry.name), join(game, entry.name), {
      recursive: true,
      filter: (path) => {
        const local = relative(cwd, path).split(sep).join('/');
        return !ignoredDirectories.has(basename(path)) && local !== 'public/a' && local !== 'public/assets';
      },
    });
  }
  const settings = join(cwd, '.gm/game.json');
  await assertNoSymlinks(cwd, settings);
  const gameSettings = await maybeRead(settings);
  if (gameSettings) {
    await mkdir(join(game, '.gm'));
    await writeFile(join(game, '.gm/game.json'), gameSettings);
  }
  return game;
}
