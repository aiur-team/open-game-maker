import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { atlasDatabasePath } from './atlas.js';

/** Fingerprint the non-card inputs used when the catalogue synthesizes file-only assets. */
export async function libraryFileFingerprint(root: string): Promise<string> {
  const hash = createHash('sha256');
  const raw = JSON.parse(await readFile(join(root, 'catalog.json'), 'utf8')) as {
    packs: Array<{ id?: unknown; version?: unknown }>;
  };
  if (!Array.isArray(raw.packs)) throw new Error('Invalid catalogue packs');
  const atlas = atlasDatabasePath(root);
  // SQLite rewrites a WAL database's shared-memory file on every read, including this backfill's own.
  const atlasSharedMemory = `${atlas}-shm`;
  const readInfo = async (path: string) => {
    try {
      return await lstat(path);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      return undefined;
    }
  };
  const record = (target: ReturnType<typeof createHash>, path: string, info: Awaited<ReturnType<typeof readInfo>>) => {
    target.update(
      info
        ? `${relative(root, path)}\0${info.ino}\0${info.mode}\0${info.size}\0${info.mtimeMs}\0${info.ctimeMs}\n`
        : `${relative(root, path)}\0missing\n`,
    );
  };
  const mark = async (target: ReturnType<typeof createHash>, path: string) => {
    const info = await readInfo(path);
    record(target, path, info);
    return info;
  };
  const walk = async (
    target: ReturnType<typeof createHash>,
    directory: string,
    known?: Awaited<ReturnType<typeof readInfo>>,
  ): Promise<void> => {
    const info = known ?? (await mark(target, directory));
    if (!info?.isDirectory() || info.isSymbolicLink()) return;
    const entries = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => join(directory, entry.name) !== atlasSharedMemory)
      .sort((a, b) => a.name.localeCompare(b.name));
    for (let at = 0; at < entries.length; at += 64) {
      const batch = entries.slice(at, at + 64);
      const paths = batch.map((entry) => join(directory, entry.name));
      const stats = await Promise.all(paths.map(readInfo));
      paths.forEach((path, index) => record(target, path, stats[index]));
      for (let index = 0; index < batch.length; index++) {
        if (batch[index]!.isDirectory() && stats[index]) await walk(target, paths[index]!, stats[index]);
      }
    }
  };
  const packs = raw.packs
    .filter(
      (pack): pack is { id: string; version: string } =>
        typeof pack.id === 'string' &&
        /^[a-z0-9][a-z0-9-]*$/u.test(pack.id) &&
        typeof pack.version === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(pack.version),
    )
    .sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  const digests = Array<string>(packs.length);
  let next = 0;
  const worker = async () => {
    while (next < packs.length) {
      const at = next++;
      const pack = packs[at]!;
      const digest = createHash('sha256');
      const packRoot = join(root, 'packs', pack.id);
      // Not marked: the folder's own times change whenever any scratch file comes and goes inside it.
      const packInfo = await readInfo(packRoot);
      if (packInfo?.isDirectory() && !packInfo.isSymbolicLink()) {
        await mark(digest, join(packRoot, 'pack.json'));
        const versionRoot = join(packRoot, pack.version);
        const versionInfo = await mark(digest, versionRoot);
        if (versionInfo?.isDirectory() && !versionInfo.isSymbolicLink())
          await walk(digest, join(versionRoot, 'extracted'));
      }
      digests[at] = digest.digest('hex');
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, packs.length) }, worker));
  for (const digest of digests) hash.update(digest);
  await mark(hash, atlas);
  await mark(hash, `${atlas}-wal`);
  return hash.digest('hex');
}
