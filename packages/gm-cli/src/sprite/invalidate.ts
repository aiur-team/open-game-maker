import { readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/** Remove stale derivatives of an asset before refusing it or replacing its rights. */
export async function invalidateDerivatives(root: string, id: string, current: unknown): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const removed: string[] = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      removed.push(...(await invalidateDerivatives(path, id, current)));
    } else if (entry.isFile() && entry.name.endsWith('.png.provenance.json')) {
      let info: { source_rights?: Record<string, unknown> };
      try {
        info = JSON.parse(await readFile(path, 'utf8')) as typeof info;
      } catch {
        continue;
      }
      if (
        info.source_rights &&
        id in info.source_rights &&
        JSON.stringify(info.source_rights[id]) !== JSON.stringify(current)
      ) {
        const image = path.slice(0, -'.provenance.json'.length);
        removed.push(image);
        await unlink(image).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
        await unlink(image.slice(0, -'.png'.length) + '.json').catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    }
  }
  return removed;
}

/** Find source IDs recorded on existing model-derived sheets. */
export async function derivativeSourceIds(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const ids = new Set<string>();
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      for (const id of await derivativeSourceIds(path)) ids.add(id);
    } else if (entry.isFile() && entry.name.endsWith('.png.provenance.json')) {
      try {
        const data = JSON.parse(await readFile(path, 'utf8')) as { source_rights?: Record<string, unknown> };
        for (const id of Object.keys(data.source_rights ?? {})) ids.add(id);
      } catch {
        // Other sprites may use an unrelated provenance format.
      }
    }
  }
  return [...ids];
}
