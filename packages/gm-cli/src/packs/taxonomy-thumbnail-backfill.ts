import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { backfillTaxonomyThumbnails, type CatalogPackInput } from '@ogm/asset-cards';

import type { GmContext } from '../command.js';

const execFileAsync = promisify(execFile);
type BackfillReport = Awaited<ReturnType<typeof backfillTaxonomyThumbnails>>;

export async function runTaxonomyThumbnailBackfill(
  ctx: GmContext,
  root: string,
  pack?: CatalogPackInput,
): Promise<BackfillReport> {
  const runner = ctx.home && join(ctx.home, '.local/state/ogm/scratch/heavy-run.sh');
  const worker = fileURLToPath(new URL('./taxonomy-thumbnail-worker.js', import.meta.url));
  if (!runner || !existsSync(runner) || !existsSync(worker)) {
    return backfillTaxonomyThumbnails(root, pack ? { pack } : undefined);
  }

  const { stdout } = await execFileAsync(runner, [process.execPath, worker, root, JSON.stringify(pack ?? null)]);
  const report = stdout
    .split(/\r?\n/u)
    .reverse()
    .find((line) => line.startsWith('{'));
  if (!report) throw new Error('Thumbnail worker returned no report');
  return JSON.parse(report) as BackfillReport;
}

/** The installed pack can precede the next catalogue index refresh. */
export async function refreshIntakeTaxonomyThumbnails<T extends { collection: string; status: string }>(
  ctx: GmContext,
  root: string,
  result: T,
): Promise<T & { thumbnail_error?: string }> {
  const id = /^t[12]:([a-z0-9-]+)@/u.exec(result.collection)?.[1];
  if (result.status !== 'imported' || !id) return result;
  const packRoot = join(root, 'packs', id);
  if (!existsSync(join(packRoot, 'pack.json'))) return result;
  try {
    const collection = JSON.parse(await readFile(join(packRoot, 'collection.card.json'), 'utf8')) as { id: string };
    if (collection.id !== result.collection) return result;
    const pack = JSON.parse(await readFile(join(packRoot, 'pack.json'), 'utf8')) as {
      vendor: string;
      title: string;
      license: string;
      current: string;
    };
    await runTaxonomyThumbnailBackfill(ctx, root, {
      id,
      vendor: pack.vendor,
      title: pack.title,
      license: pack.license,
      version: pack.current,
    });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.err(`Taxonomy thumbnails: ${message}. Retry with gm packs thumbnails.`);
    return { ...result, thumbnail_error: message };
  }
}
