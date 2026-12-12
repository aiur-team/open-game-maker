import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { Sha256Schema } from '@ogm/contracts';
import { buildDir, isServableId } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import {
  discardExportPairing,
  exportDirectory,
  exportsRoot,
  layoutSourceSchema,
  personalSourceSchema,
  readJson,
  readRecord,
} from './store.js';

const sweepIntervalMs = 60 * 60_000;
const abandonedAfterMs = 24 * 60 * 60_000;

async function entries(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function abandoned(path: string, now: number): Promise<boolean> {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return Boolean(info && now - info.mtimeMs >= abandonedAfterMs);
}

export async function sweepExports(
  gamesRoot: string,
  now = Date.now(),
  onUnpublishedPairing?: (source: { exportId: string; userId: string }) => void,
): Promise<number> {
  const root = exportsRoot(gamesRoot);
  const records = join(root, 'records');
  let removed = 0;
  for (const entry of await entries(records)) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const id = entry.name.slice(0, -'.json'.length);
    const record = await readRecord(gamesRoot, id);
    if (!record || Date.parse(record.response.expiresAt) > now) continue;
    if (record.response.mode === 'personal') {
      await rm(exportDirectory(gamesRoot, id), { recursive: true, force: true });
    }
    await rm(join(records, entry.name), { force: true });
    removed++;
  }

  const layouts = join(root, 'layouts');
  for (const entry of await entries(layouts)) {
    if (!entry.isDirectory() || !Sha256Schema.safeParse(entry.name).success) continue;
    const path = join(layouts, entry.name);
    const source = layoutSourceSchema.safeParse(await readJson(join(path, 'source.json')));
    if (!source.success || !isServableId(source.data.gameId) || !isServableId(source.data.buildId)) continue;
    if (await pathExists(buildDir(gamesRoot, source.data.gameId, source.data.buildId))) continue;
    await rm(path, { recursive: true, force: true });
    removed++;
  }

  for (const entry of await entries(layouts)) {
    if (!entry.isDirectory() || !entry.name.startsWith('.layout-')) continue;
    const path = join(layouts, entry.name);
    if (!(await abandoned(path, now))) continue;
    await rm(path, { recursive: true, force: true });
    removed++;
  }

  const personal = join(root, 'personal');
  for (const entry of await entries(personal)) {
    if (!entry.isDirectory()) continue;
    const path = join(personal, entry.name);
    if (!(await abandoned(path, now))) continue;
    const source = personalSourceSchema.safeParse(await readJson(join(path, 'source.json')));
    const temporary = entry.name.startsWith('.personal-');
    if (!temporary && (!source.success || source.data.exportId !== entry.name)) continue;
    const published = source.success ? await readRecord(gamesRoot, source.data.exportId) : undefined;
    if (!temporary && published) continue;
    if (!published && source.success) onUnpublishedPairing?.(source.data);
    await rm(path, { recursive: true, force: true });
    removed++;
  }
  return removed;
}

export function startExportSweep(deps: AppDeps): () => void {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const removed = await sweepExports(deps.config.gamesRoot, Date.now(), ({ exportId, userId }) => {
        discardExportPairing(deps.db, exportId, userId);
      });
      if (removed) deps.log({ event: 'handheld_export_sweep', removed });
    } catch (error) {
      deps.log({ event: 'handheld_export_sweep_failed', error: String(error) });
    } finally {
      running = false;
    }
  };
  void sweep();
  const interval = setInterval(() => void sweep(), sweepIntervalMs);
  interval.unref();
  return () => clearInterval(interval);
}
