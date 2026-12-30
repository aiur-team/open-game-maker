import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { collectionParts } from '@ogm/asset-cards/lock-entry';
import type { LockEntry } from '@ogm/contracts';

import { signedInApp } from '../account/store.js';
import { CommandError, type GmContext } from '../command.js';
import { sha256File } from '../lock.js';

/*
 * Where a machine without the asset library keeps what `gm assets` fetched from the app (#4694): beside the asset
 * cache, outside every game, so that no original gets into a repository.
 */

const storeRoot = (ctx: GmContext) =>
  join(ctx.env?.XDG_CACHE_HOME || join(ctx.home ?? homedir(), '.cache'), 'ogm', 'library');

/** The folder of fetched files, on a machine that has an app's library in place of its own. */
export function downloadsOf(ctx: GmContext): string | undefined {
  if (ctx.assetsRoot !== null) return undefined;
  const root = storeRoot(ctx);
  return existsSync(root) || signedInApp(ctx) !== undefined ? root : undefined;
}

/** A path that the app named, inside its own folder here. */
function inside(root: string, path: string): string {
  if (path.split(/[/\\]/u).some((part) => ['', '.', '..'].includes(part)) || path.includes('\0'))
    throw new CommandError(`the app named a file outside its asset: ${JSON.stringify(path)}`);
  return join(root, path);
}

export function originalPath(downloads: string, id: string, path: string): string {
  const { slug, version } = collectionParts(id);
  return inside(inside(join(downloads, 'originals'), `${slug}/${version}`), path);
}

/** Stand-ins go by the original they stand for, so a newer version of the asset never uses an older one's. */
export const standInPath = (downloads: string, entry: Pick<LockEntry, 'sha256'>, path: string) =>
  inside(join(downloads, 'stand-ins', entry.sha256), path);

export const previewPath = (downloads: string, name: string) => inside(join(downloads, 'previews'), name);

/** Others see the whole file or none, however this ends. */
export async function keep(path: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const next = `${path}.${randomBytes(6).toString('hex')}`;
  try {
    await writeFile(next, bytes, { flag: 'wx' });
    await rename(next, path);
  } finally {
    await rm(next, { force: true });
  }
}

export type LocalFile = { path: string; absolute: string; sha256: string };

async function present(path: string, absolute: string): Promise<LocalFile | undefined> {
  return existsSync(absolute) ? { path, absolute, sha256: await sha256File(absolute) } : undefined;
}

const locked = (entry: LockEntry) => [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];

/** Whether a file of the lock is here and whole. */
export async function hasOriginal(downloads: string, id: string, file: { path: string; sha256: string }) {
  const found = await present(file.path, originalPath(downloads, id, file.path));
  return found?.sha256 === file.sha256;
}

/** What this machine has for a lock entry: every original, else the stand-in, else nothing. */
export async function fetchedFiles(
  entry: LockEntry,
  downloads: string,
): Promise<{ files: LocalFile[]; standIn: boolean } | undefined> {
  const files = locked(entry);
  const originals = await Promise.all(files.map(({ path }) => present(path, originalPath(downloads, entry.id, path))));
  if (originals.every((found, at) => found?.sha256 === files[at]!.sha256))
    return { files: originals as LocalFile[], standIn: false };
  const standIns = await Promise.all(files.map(({ path }) => present(path, standInPath(downloads, entry, path))));
  /* Only the files a build reads have a stand-in; the first is the asset itself. */
  return standIns[0] ? { files: standIns.filter((found) => found !== undefined), standIn: true } : undefined;
}

/** Why a game with a stand-in stays here, and what to choose instead. */
export const standInAdvice = (id: string) =>
  `this is a stand-in, not the asset: its licence keeps the original at the studio, and a game cannot be published with it. ` +
  `Choose an asset that may be passed on (gm assets search <words> --rights cc0), or ask an admin of the app to set ` +
  `original files to members and then run gm assets use ${id} again`;
