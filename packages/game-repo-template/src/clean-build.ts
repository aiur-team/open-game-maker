import { readdir, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';

const absent = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  return [];
};

async function distFiles({ dir }: { dir: string }): Promise<string[]> {
  const entries = await readdir(join(dir, 'dist'), { recursive: true, withFileTypes: true }).catch(absent);
  return entries.filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
}

/**
 * Leave exactly the `dist/` a fresh checkout would build. Builds only add to `dist/`, so without its build info every
 * current file is written again, and whatever an earlier commit left behind is not. The old files stay until then,
 * because other commands on this host run from them. They are marked with a fixed time rather than compared with the
 * clock, because the time a file system gives a new file can be slightly behind `Date.now()`.
 */
export async function cleanBuild(packages: readonly { dir: string }[], build: () => Promise<unknown>): Promise<void> {
  for (const { dir } of packages) {
    for (const folder of [dir, join(dir, 'dist')]) {
      for (const file of await readdir(folder).catch(absent)) {
        if (file.endsWith('.tsbuildinfo')) await rm(join(folder, file), { force: true });
      }
    }
  }
  const files = async () => (await Promise.all(packages.map(distFiles))).flat();
  for (const file of await files()) await utimes(file, 0, 0);
  await build();
  for (const file of await files()) if ((await stat(file)).mtimeMs === 0) await rm(file);
}
