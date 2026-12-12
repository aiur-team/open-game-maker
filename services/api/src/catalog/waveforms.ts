import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { CatalogAsset, CatalogIndex } from '@ogm/asset-cards';
import { resolveCatalogMediaFile } from './media.js';

const run = promisify(execFile);
export const WAVEFORM_BUCKETS = 200;
const SAMPLE_RATE = 8000;
const MAX_SECONDS = 300;
const MAX_BYTES = 128 * 1024 * 1024;
const AUDIO_KINDS = new Set(['music', 'sfx', 'voice']);

/** Downsampled stereo PCM is bounded before it enters memory, then reduced across both channels. */
export async function generateWaveform(path: string): Promise<number[]> {
  const info = await stat(path);
  if (info.size > MAX_BYTES) return [];
  const { stdout: durationText } = await run(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      path,
    ],
    { timeout: 10_000, maxBuffer: 4096 },
  );
  const duration = Number(durationText.trim());
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS) return [];
  const { stdout } = await run(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      path,
      '-vn',
      '-ac',
      '2',
      '-ar',
      String(SAMPLE_RATE),
      '-f',
      'f32le',
      'pipe:1',
    ],
    { encoding: 'buffer', timeout: 30_000, maxBuffer: (MAX_SECONDS + 1) * SAMPLE_RATE * 8 },
  );
  const frames = Math.floor(stdout.length / 8);
  if (!frames) return [];
  const peaks = Array<number>(WAVEFORM_BUCKETS).fill(0);
  for (let frame = 0; frame < frames; frame++) {
    const bucket = Math.min(WAVEFORM_BUCKETS - 1, Math.floor((frame * WAVEFORM_BUCKETS) / frames));
    for (let channel = 0; channel < 2; channel++) {
      const value = stdout.readFloatLE(frame * 8 + channel * 4);
      if (Number.isFinite(value)) peaks[bucket] = Math.max(peaks[bucket]!, Math.min(1, Math.abs(value)));
    }
  }
  return peaks.map((value) => Math.round(value * 1000) / 1000);
}

function validPeaks(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    (value.length === 0 || value.length === WAVEFORM_BUCKETS) &&
    value.every((peak) => typeof peak === 'number' && Number.isFinite(peak) && peak >= 0 && peak <= 1)
  );
}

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
export function waveformCache(root: string, generate = generateWaveform, maxQueued = 256) {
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
    const hash = createHash('sha256')
      .update(JSON.stringify([file.path, info.size, info.mtimeMs, info.ctimeMs, 1]))
      .digest('hex');
    return { path: file.path, key: hash, cachePath: join(root, 'index', 'waveform-peaks-v1', `${hash}.json`) };
  };
  const read = async (key: string, cachePath: string): Promise<number[] | undefined> => {
    const remembered = memory.get(key);
    if (remembered) return remembered;
    try {
      const value: unknown = JSON.parse(await readFile(cachePath, 'utf8'));
      if (!validPeaks(value)) return undefined;
      memory.set(key, value);
      return value;
    } catch {
      return undefined;
    }
  };
  return {
    async describe(
      asset: CatalogAsset,
      catalog: CatalogIndex,
    ): Promise<{ revision: string; peaks?: number[] } | undefined> {
      const file = await lookup(asset, catalog);
      if (!file) return undefined;
      const peaks = await read(file.key, file.cachePath);
      return { revision: file.key, ...(peaks ? { peaks } : {}) };
    },
    async get(asset: CatalogAsset, catalog: CatalogIndex): Promise<number[] | undefined> {
      const file = await lookup(asset, catalog);
      if (!file) return [];
      const cached = await read(file.key, file.cachePath);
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
        const safe = validPeaks(peaks) ? peaks : [];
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
