import type { CatalogIndex } from '@ogm/asset-cards';
import { audioRole, type waveformCache } from './waveforms.js';

/** Count only results that a separate cache instance can read from disk. */
export async function backfillWaveforms(
  catalog: CatalogIndex,
  generator: ReturnType<typeof waveformCache>,
  verifier: ReturnType<typeof waveformCache>,
): Promise<{ completed: number; flat: number; skipped: number; deferred: number }> {
  let completed = 0;
  let flat = 0;
  let skipped = 0;
  let deferred = 0;
  for (const asset of catalog.assets) {
    if (!audioRole(asset)) continue;
    if (!(await verifier.describe(asset, catalog))) {
      skipped++;
      continue;
    }
    const peaks = await generator.get(asset, catalog);
    const saved = peaks === undefined ? undefined : (await verifier.describe(asset, catalog))?.peaks;
    if (saved === undefined) {
      deferred++;
      continue;
    }
    completed++;
    if (!saved.length) flat++;
  }
  return { completed, flat, skipped, deferred };
}
