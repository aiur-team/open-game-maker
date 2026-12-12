import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const WAVEFORM_BUCKETS = 200;
const isM4a = (path: string) => extname(path).toLowerCase() === '.m4a';
export const waveformCacheKey = (
  path: string,
  { size, mtimeMs, ctimeMs }: Pick<Stats, 'size' | 'mtimeMs' | 'ctimeMs'>,
) =>
  createHash('sha256')
    .update(JSON.stringify([path, size, mtimeMs, ctimeMs, isM4a(path) ? 2 : 1]))
    .digest('hex');

export function isWaveformPeaks(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    (value.length === 0 || value.length === WAVEFORM_BUCKETS) &&
    value.every((peak) => typeof peak === 'number' && Number.isFinite(peak) && peak >= 0 && peak <= 1)
  );
}
const SAMPLE_RATE = 8000;
const MAX_SECONDS = 300;
const MAX_BYTES = 128 * 1024 * 1024;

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
  return peaksFromPcm(stdout);
}

function peaksFromPcm(stdout: Buffer): number[] {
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

/** Decode intake audio from a bounded stream without letting media open additional local files. */
export async function generateIntakeWaveform(path: string): Promise<number[]> {
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_BYTES) return [];
  // M4A can put its index after the audio. Cache stdin so FFmpeg can seek back without file access.
  const seekable = isM4a(path);
  const maxOutput = (MAX_SECONDS + 1) * SAMPLE_RATE * 8;
  const pcm = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        seekable ? 'cache,pipe' : 'pipe',
        '-format_whitelist',
        'wav,mp3,ogg,flac,mov,aiff',
        '-i',
        seekable ? 'cache:pipe:0' : 'pipe:0',
        '-t',
        String(MAX_SECONDS + 1),
        '-vn',
        '-ac',
        '2',
        '-ar',
        String(SAMPLE_RATE),
        '-f',
        'f32le',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const input = createReadStream(path, { end: MAX_BYTES - 1 });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let stderr = '';
    let finished = false;
    const fail = (error: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      input.destroy();
      child.kill('SIGKILL');
      reject(error);
    };
    const timeout = setTimeout(() => fail(new Error('Audio decoder timed out')), 30_000);
    input.once('error', fail);
    child.once('error', fail);
    child.stdout.once('error', fail);
    child.stderr.once('error', fail);
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4096);
    });
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EPIPE') input.destroy();
      else fail(error);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxOutput) fail(new Error('Audio decoder output exceeded its limit'));
      else chunks.push(chunk);
    });
    child.once('close', (code, signal) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      input.destroy();
      if (code !== 0)
        reject(Object.assign(new Error('Audio decoder could not read the input'), { code, signal, stderr }));
      else resolve(Buffer.concat(chunks, bytes));
    });
    input.pipe(child.stdin);
  });
  if (Math.floor(pcm.length / 8) > MAX_SECONDS * SAMPLE_RATE) return [];
  return peaksFromPcm(pcm);
}
