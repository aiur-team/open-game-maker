import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';

import { assetFolders } from './asset-game-paths.js';
import type { GmContext } from './command.js';
import { readLock } from './lock.js';
import { resolveEntry } from './resolve.js';

const AUDIO = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac']);
/** Not the game's songs: a joined file or a copied soundtrack is made in `review`. */
const SKIP = new Set(['node_modules', '.git', 'dist', 'review']);

function audioFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : audioFiles(join(dir, entry.name));
    return entry.isFile() && AUDIO.has(extname(entry.name).toLowerCase()) ? [join(dir, entry.name)] : [];
  });
}

/** Look a trailer's songs up by sha256: the named file, the game's locked assets and their library, the game's files. */
export async function songFinder(
  ctx: GmContext,
  game: string,
  record: string,
  named: string | undefined,
  sha256Of: (file: string) => string,
): Promise<(sha256: string) => string | undefined> {
  const allowed = named?.startsWith(join(game, 'review') + sep) ? undefined : named;
  const wanted = existsSync(record) ? readFileSync(record, 'utf8') : '';
  const locked = new Map<string, string>();
  const lock = await readLock(game).catch(() => null);
  for (const entry of lock?.assets ?? []) {
    if (!wanted.includes(entry.sha256)) continue;
    const found = await resolveEntry(entry, {
      cwd: assetFolders(game).files,
      assetsRoot: ctx.assetsRoot,
      blobRoot: ctx.blobRoot,
    });
    if (found.ok) locked.set(entry.sha256, found.primary);
  }
  return (sha256) =>
    allowed !== undefined && sha256Of(allowed) === sha256
      ? allowed
      : (locked.get(sha256) ?? audioFiles(game).find((file) => sha256Of(file) === sha256));
}

/** The original file behind each audio id; a build's own copy differs from host to host. */
export async function lockedSongs(game: string): Promise<(id: string) => string | undefined> {
  const lock = await readLock(game).catch(() => null);
  return (id) => lock?.assets.find((entry) => entry.id === id)?.sha256;
}
