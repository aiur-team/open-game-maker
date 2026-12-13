import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';

import { catalogAudioSourceHash, isWaveformPeaks, type CatalogAsset } from '@ogm/asset-cards';

/** Accept only an unchanged source's local, bounded intake result under its own pack. */
export async function readIntakeWaveform(
  root: string,
  asset: CatalogAsset,
  source: Stats,
  sourcePath: string,
): Promise<number[] | undefined> {
  const hash = catalogAudioSourceHash(asset);
  if (!hash || !/^[a-z0-9][a-z0-9-]*$/u.test(asset.pack.id)) return;
  const name = createHash('sha256').update(asset.id).digest('hex');
  try {
    const base = await realpath(root);
    const actualSource = await realpath(sourcePath);
    const top = ['packs', 'inspiration'].find((entry) => {
      const local = relative(join(base, entry, asset.pack.id), actualSource);
      return local !== '' && local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local);
    });
    if (!top) return;
    const candidate = join(base, top, asset.pack.id, 'derived', 'waveforms', `${name}.json`);
    const [info, resolved] = await Promise.all([lstat(candidate), realpath(candidate)]);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16_384 || resolved !== candidate) return;
    const value: unknown = JSON.parse(await readFile(candidate, 'utf8'));
    if (!value || typeof value !== 'object') return;
    const record = value as {
      sourceHash?: unknown;
      size?: unknown;
      mtimeMs?: unknown;
      ctimeMs?: unknown;
      peaks?: unknown;
    };
    if (
      record.sourceHash !== hash ||
      record.size !== source.size ||
      record.mtimeMs !== source.mtimeMs ||
      record.ctimeMs !== source.ctimeMs ||
      !isWaveformPeaks(record.peaks)
    )
      return;
    // Older piped M4A decodes could report success without reading any samples.
    if (!record.peaks.length && extname(actualSource).toLowerCase() === '.m4a') return;
    return record.peaks;
  } catch {
    return;
  }
}
