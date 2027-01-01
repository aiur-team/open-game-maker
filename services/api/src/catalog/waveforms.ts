import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  generateIntakeWaveform,
  isWaveformPeaks,
  waveformCacheKey,
  type CatalogAsset,
  type CatalogIndex,
} from '@ogm/asset-cards';
import { resolveCatalogMediaFile } from './media.js';
import { readIntakeWaveform } from './intake-waveforms.js';

export { generateWaveform, WAVEFORM_BUCKETS } from '@ogm/asset-cards';
const AUDIO_KINDS = new Set(['music', 'sfx', 'voice']);

export function audioRole(asset: CatalogAsset): 'source' | 'loop' | 'clip' | undefined {
  if (!asset.kind || !AUDIO_KINDS.has(asset.kind)) return undefined;
  if (asset.previews.source) return 'source';
  if (asset.previews.loop) return 'loop';
  if (asset.previews.clip) return 'clip';
  return undefined;
}

/** Invalid containers cannot recover without the file changing; process and resource errors can. */
function invalidAudio(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as { code?: unknown; killed?: boolean; signal?: unknown; stderr?: unknown };
  if (typeof failure.code !== 'number' || failure.killed || failure.signal) return false;
  const stderr = Buffer.isBuffer(failure.stderr) ? failure.stderr.toString('utf8') : String(failure.stderr ?? '');
  return /invalid data found when processing input|moov atom not found|unknown (?:input )?format/i.test(stderr);
}

/** Persistent by file identity and revision; concurrent requests share bounded decoding work. */
export function waveformCache(root: string, generate = generateIntakeWaveform, maxQueued = 256) {
  const pending = new Map<string, Promise<number[] | undefined>>();
  const retryAfter = new Map<string, number>();
  const memory = new Map<string, number[]>();
  let running = 0;
  const queue: (() => void)[] = [];
  const runLimited = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= 2) await new Promise<void>((resolve) => queue.push(resolve));
    else running++;
    try {
      return await work();
    } finally {
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  };
  const lookup = async (asset: CatalogAsset, catalog: CatalogIndex) => {
    const role = audioRole(asset);
    if (!role) return undefined;
    const file = await resolveCatalogMediaFile(root, catalog, asset.id, role);
    if (!file || !file.mime.startsWith('audio/')) return undefined;
    const info = await stat(file.path).catch(() => undefined);
    if (!info) return undefined;
    const hash = waveformCacheKey(file.path, info);
    return { path: file.path, info, key: hash, cachePath: join(root, 'index', 'waveform-peaks-v1', `${hash}.json`) };
  };
  const read = async (key: string, cachePath: string): Promise<number[] | undefined> => {
    const remembered = memory.get(key);
    if (remembered) return remembered;
    try {
      const value: unknown = JSON.parse(await readFile(cachePath, 'utf8'));
      if (!isWaveformPeaks(value)) return undefined;
      memory.set(key, value);
      return value;
    } catch {
      return undefined;
    }
  };
  const available = async (asset: CatalogAsset, file: NonNullable<Awaited<ReturnType<typeof lookup>>>) => {
    const cached = await read(file.key, file.cachePath);
    if (cached !== undefined) return cached;
    const intake = await readIntakeWaveform(root, asset, file.info, file.path);
    if (intake !== undefined) memory.set(file.key, intake);
    return intake;
  };
  return {
    async describe(
      asset: CatalogAsset,
      catalog: CatalogIndex,
    ): Promise<{ revision: string; peaks?: number[] } | undefined> {
      const file = await lookup(asset, catalog);
      if (!file) return undefined;
      const peaks = await available(asset, file);
      return { revision: file.key, ...(peaks ? { peaks } : {}) };
    },
    async get(asset: CatalogAsset, catalog: CatalogIndex): Promise<number[] | undefined> {
      const file = await lookup(asset, catalog);
      if (!file) return [];
      const cached = await available(asset, file);
      if (cached) return cached;
      const existing = pending.get(file.key);
      if (existing) return existing;
      if ((running >= 2 && queue.length >= maxQueued) || (retryAfter.get(file.key) ?? 0) > Date.now()) return undefined;
      const task = runLimited(async () => {
        let peaks: number[];
        try {
          peaks = await generate(file.path);
        } catch (error) {
          if (invalidAudio(error)) peaks = [];
          else {
            // A missing decoder, timeout or transient I/O failure should recover without changing the audio file.
            retryAfter.set(file.key, Date.now() + 60_000);
            return undefined;
          }
        }
        retryAfter.delete(file.key);
        const safe = isWaveformPeaks(peaks) ? peaks : [];
        memory.set(file.key, safe);
        // The API may have a read-only library; in-memory caching still keeps requests usable.
        try {
          await mkdir(join(root, 'index', 'waveform-peaks-v1'), { recursive: true });
          await writeFile(file.cachePath, JSON.stringify(safe));
        } catch {
          /* The server can still serve the in-memory result. */
        }
        return safe;
      }).finally(() => pending.delete(file.key));
      pending.set(file.key, task);
      return task;
    },
  };
}

/** The peaks of a sound, or that they are still being made: a page never waits for them longer than a second. */
export async function waveformNow(
  waveforms: ReturnType<typeof waveformCache>,
  asset: CatalogAsset,
  source: CatalogIndex,
) {
  return Promise.race([
    waveforms
      .get(asset, source)
      .then((peaks) => (peaks ? { peaks } : { pending: true as const, retryAfterMs: 60_000 })),
    new Promise<{ pending: true }>((resolve) => setTimeout(() => resolve({ pending: true }), 1000)),
  ]);
}
