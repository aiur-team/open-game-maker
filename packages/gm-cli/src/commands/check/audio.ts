import { execFile } from 'node:child_process';
import { access, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { gameFolder } from '../../capture-folders.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { resolveContainedPath } from '../../context.js';

const execFileAsync = promisify(execFile);

export type AudioLoudness = {
  integratedLufs: number;
  truePeakDbfs: number;
  withinLoudnessTarget: boolean;
  withinPeakTarget: boolean;
};

export type CuePeak = { id: string; peakDb: number; withinPeakTarget: boolean };

export function parseEbur128(stderr: string): AudioLoudness {
  const summaryStart = stderr.lastIndexOf('Summary:');
  const summary = summaryStart < 0 ? stderr : stderr.slice(summaryStart);
  const integrated = /\bI:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*LUFS/i.exec(summary);
  const truePeak = /True peak:\s*Peak:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*dBFS/i.exec(summary);
  if (!integrated || !truePeak) throw new Error('ffmpeg did not report integrated loudness and true peak');
  const integratedLufs = integrated[1]!.toLowerCase() === '-inf' ? -Infinity : Number(integrated[1]);
  const truePeakDbfs = truePeak[1]!.toLowerCase() === '-inf' ? -Infinity : Number(truePeak[1]);
  return {
    integratedLufs,
    truePeakDbfs,
    withinLoudnessTarget: integratedLufs >= -20 && integratedLufs <= -16,
    withinPeakTarget: truePeakDbfs <= -1,
  };
}

export async function measureAudioFile(path: string): Promise<AudioLoudness> {
  const { stderr } = await execFileAsync(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { maxBuffer: 4 * 1024 * 1024, timeout: 120_000, killSignal: 'SIGKILL' },
  );
  return parseEbur128(stderr);
}

export async function measureCuePeaks(ctx: Parameters<GmCommand['run']>[0]): Promise<CuePeak[]> {
  const publicDir = gameFolder(ctx.cwd, 'public', 'public');
  const manifestDir = resolve(publicDir, 'assets');
  let manifest: { assets?: Record<string, { file?: Record<string, string> }>; tiers?: string[] };
  try {
    manifest = JSON.parse(await readFile(resolve(manifestDir, 'manifest.json'), 'utf8')) as typeof manifest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const miniOnly = manifest.tiers?.length === 1 && manifest.tiers[0] === 'mini';
  const audio = Object.entries(manifest.assets ?? {}).flatMap(([id, item]) => {
    const files = item.file;
    const fallback = files?.['*'];
    const file = miniOnly
      ? (files?.mini ?? fallback ?? '')
      : (fallback ?? files?.desktop ?? files?.mobile ?? files?.mini ?? '');
    return /\.(mp3|wav|m4a|aac|ogg|opus)$/iu.test(file) ? [[id, file] as const] : [];
  });
  const peaks: CuePeak[] = [];
  for (const [id, file] of audio) {
    const contentAddressed = /^\/a\/[a-f0-9]{64}\.[a-z0-9]+$/u.test(file);
    const root = contentAddressed ? publicDir : manifestDir;
    const relativePath = contentAddressed ? file.slice(1) : file.replace(/^\/+/, '').replace(/^a\//u, '');
    const realCue = await resolveContainedPath(root, resolve(root, relativePath));
    if (!realCue || !(await stat(realCue)).isFile())
      throw new Error(`audio cue ${id} is outside ${contentAddressed ? 'public' : 'public/assets'} or is not a file`);
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-hide_banner', '-nostats', '-i', realCue, '-af', 'volumedetect', '-f', 'null', '-'],
      { maxBuffer: 2 * 1024 * 1024, timeout: 120_000, killSignal: 'SIGKILL' },
    );
    const match = /max_volume:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*dB/i.exec(stderr);
    if (!match) throw new Error(`ffmpeg did not report a peak for ${id}`);
    const peakDb = match[1]!.toLowerCase() === '-inf' ? -Infinity : Number(match[1]);
    peaks.push({ id, peakDb, withinPeakTarget: peakDb <= -1 });
  }
  return peaks;
}

export const command: GmCommand = {
  name: 'check audio',
  summary: 'measure rendered audio against loudness and true-peak targets',
  usage: '--file <audio-file> [--json]',
  example: 'check audio --file shots/audio-review.wav',
  flags: {
    file: { type: 'string', help: 'rendered audio file to measure with ffmpeg ebur128' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help check audio');
    if (typeof flags.file !== 'string' || flags.file.length === 0)
      throw new UsageError('--file is required', 'gm check audio --file <audio-file>');
    const path = resolve(ctx.cwd, flags.file);
    try {
      await access(path);
    } catch {
      throw new UsageError(`audio file not found: ${flags.file}`, 'gm check audio --file <audio-file>');
    }
    const [result, cuePeaks] = await Promise.all([measureAudioFile(path), measureCuePeaks(ctx)]);
    const ok = result.withinLoudnessTarget && result.withinPeakTarget && cuePeaks.every((cue) => cue.withinPeakTarget);
    if (ctx.json)
      ctx.out(JSON.stringify({ file: flags.file, targetLufs: [-18, 2], maxTruePeakDbfs: -1, ...result, cuePeaks, ok }));
    else {
      ctx.out(`integrated loudness: ${result.integratedLufs.toFixed(1)} LUFS (target -18 ±2)`);
      ctx.out(`true peak: ${result.truePeakDbfs.toFixed(1)} dBFS (maximum -1)`);
      if (!result.withinLoudnessTarget) ctx.err('integrated loudness is outside the -18 ±2 LUFS target');
      if (!result.withinPeakTarget) ctx.err('true peak is above the -1 dBFS maximum');
      for (const cue of cuePeaks) {
        ctx.out(`cue ${cue.id}: ${cue.peakDb.toFixed(1)} dBFS`);
        if (!cue.withinPeakTarget) ctx.err(`cue ${cue.id} peak is above the -1 dBFS maximum`);
      }
    }
    return ok ? EXIT.ok : EXIT.failed;
  },
};
