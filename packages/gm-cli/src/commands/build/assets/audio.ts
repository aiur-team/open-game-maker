import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { outputName } from './files.js';
import { manifestAsset, type BuildJob, type FreshJobResult } from './types.js';

const execFileAsync = promisify(execFile);

/**
 * Encode `source` to an MP3 at `target`, applying `gainDb` (one-shots) or loudnorm when it is null (music, voice);
 * rejects with the process error (its `stderr` included) on failure.
 */
export type Mp3Encoder = (source: string, target: string, gainDb: number | null) => Promise<unknown>;

// A full music track encodes at ~0.3x real time when the host is loaded (load 85+): 120 s killed a 154 s track, failing three Goblin Cellar publishes on 2026-12-02.
const ffmpeg =
  (mini: boolean): Mp3Encoder =>
  (source, target, gainDb) =>
    execFileAsync(
      'ffmpeg',
      [
        '-nostdin',
        '-y',
        '-i',
        source,
        /* Sound only: a source can carry cover art, which ffmpeg would otherwise pack into the MP3. */
        '-vn',
        '-sn',
        '-dn',
        '-af',
        gainDb === null ? 'loudnorm=I=-16:TP=-1.5' : `volume=${gainDb.toFixed(3)}dB`,
        '-codec:a',
        'libmp3lame',
        ...(mini ? ['-ac', '1', '-ar', '22050', '-b:a', '64k'] : ['-q:a', '4']),
        target,
      ],
      { maxBuffer: 4 * 1024 * 1024, timeout: 900_000, killSignal: 'SIGKILL' },
    );

export type PeakProbe = (source: string) => Promise<number | null>;

const probePeak: PeakProbe = async (source) => {
  const { stderr } = await execFileAsync(
    'ffmpeg',
    ['-nostdin', '-i', source, '-af', 'volumedetect', '-f', 'null', '-'],
    { maxBuffer: 4 * 1024 * 1024, timeout: 900_000, killSignal: 'SIGKILL' },
  );
  const match = /max_volume:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*dB/i.exec(stderr);
  if (!match) throw new Error(`ffmpeg did not report a peak level for ${source}`);
  return match[1]!.toLowerCase() === '-inf' ? null : Number(match[1]);
};

/** Aim one-shot peaks at -1.5 dBFS; cap boosts so silence and very quiet tails do not amplify noise without bound. */
export function oneShotGainDb(peakDb: number | null): number {
  if (peakDb === null || !Number.isFinite(peakDb)) return 0;
  return Math.min(24, -1.5 - peakDb);
}

/**
 * How ffmpeg ended, then the tail of its stderr. Progress lines end in \r, not \n, so splitting on \n alone kept a
 * 30 KB progress run and lost both the error line and the cause: a 120 s timeout read as "exit status 1" (2026-12-03).
 */
function failureDetail(error: unknown): string {
  const failure = error as { stderr?: string; code?: unknown; signal?: string | null; killed?: boolean };
  const ended = failure.signal
    ? `killed by ${failure.signal}${failure.killed ? ' (gm timeout)' : ''}`
    : typeof failure.code === 'number'
      ? `exit code ${failure.code}`
      : String(error);
  const tail = (failure.stderr ?? '')
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-8);
  return [ended, ...tail].join('\n');
}

/**
 * One attempt: ffmpeg under load sometimes exits with "Conversion failed" or leaves a 0-byte file, so an empty output is
 * a failure too, and never reaches the manifest or the shared cache.
 */
async function attempt(source: string, target: string, encode: Mp3Encoder, gainDb: number | null): Promise<Buffer> {
  await rm(target, { force: true });
  try {
    await encode(source, target, gainDb);
  } catch (error) {
    throw new Error(failureDetail(error), { cause: error });
  }
  const bytes = await readFile(target).catch(() => Buffer.alloc(0));
  if (bytes.length === 0) throw new Error('ffmpeg wrote an empty file');
  return bytes;
}

/** A failed conversion is retried once; the first attempt's stderr goes to the build log either way. */
export async function buildAudio(
  job: BuildJob,
  log: (line: string) => void = () => {},
  encode?: Mp3Encoder,
  measurePeak: PeakProbe = probePeak,
): Promise<FreshJobResult> {
  const item = job.items[0]!;
  const mini = job.tiers.includes('mini');
  const encodeMp3 = encode ?? ffmpeg(mini);
  const scratch = await mkdtemp(join(tmpdir(), 'gm-build-audio-'));
  const target = join(scratch, 'output.mp3');
  try {
    let gainDb: number | null = null;
    if (job.cacheKind === 'sfx') {
      try {
        gainDb = oneShotGainDb(await measurePeak(item.source));
      } catch (first) {
        log(`${item.entry.id}: ffmpeg peak probe failed, retrying once. stderr:\n${(first as Error).message}`);
        try {
          gainDb = oneShotGainDb(await measurePeak(item.source));
        } catch (second) {
          const detail = (second as Error).message;
          log(`${item.entry.id}: ffmpeg peak probe retry failed. stderr:\n${detail}`);
          throw new Error(`${item.entry.id}: ffmpeg peak probe failed: ${detail.split('\n').slice(-2).join(' ')}`, {
            cause: second,
          });
        }
      }
    }
    let bytes: Buffer;
    try {
      bytes = await attempt(item.source, target, encodeMp3, gainDb);
    } catch (first) {
      log(`${item.entry.id}: ffmpeg failed, retrying once. stderr:\n${(first as Error).message}`);
      try {
        bytes = await attempt(item.source, target, encodeMp3, gainDb);
      } catch (second) {
        const detail = (second as Error).message;
        log(`${item.entry.id}: ffmpeg retry failed. stderr:\n${detail}`);
        const [ended, ...tail] = detail.split('\n');
        throw new Error(`${item.entry.id}: ffmpeg failed: ${[ended, ...tail.slice(-2)].join(' | ')}`, {
          cause: second,
        });
      }
    }
    const name = outputName(bytes, 'mp3');
    return {
      files: { [name]: { bytes: bytes.length, decoders: [] } },
      assets: { [item.entry.id]: manifestAsset(item, { [mini ? 'mini' : '*']: name }) },
      buffers: { [name]: bytes },
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
