import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const absent = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  return [];
};

/**
 * Leave exactly the `dist/` a fresh checkout would build. Builds only add to `dist/`, so without its build info every
 * current file is written again, and whatever an earlier commit left behind is not. The old files stay until then,
 * because other commands on this host run from them.
 */
export async function cleanBuild(packages: readonly { dir: string }[], build: () => Promise<unknown>): Promise<void> {
  for (const { dir } of packages) {
    for (const folder of [dir, join(dir, 'dist')]) {
      for (const file of await readdir(folder).catch(absent)) {
        if (file.endsWith('.tsbuildinfo')) await rm(join(folder, file), { force: true });
      }
    }
  }
  const started = Date.now();
  await build();
  for (const { dir } of packages) {
    const dist = join(dir, 'dist');
    const entries = await readdir(dist, { recursive: true, withFileTypes: true }).catch(absent);
    for (const entry of entries) {
      const path = join(entry.parentPath, entry.name);
      if (!entry.isDirectory() && (await stat(path)).mtimeMs < started) await rm(path);
    }
  }
}
