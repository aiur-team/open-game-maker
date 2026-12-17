import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { ffmpeg, FFMPEG_TIMEOUT_MS, phoneH264Args } from '../capture.js';

/** Every pane is scaled to this height before panes sit side by side, so a phone and a desktop line up. */
export const PANE_HEIGHT = 720;
/** Playwright records its WebM at 25 fps; the MP4 keeps that as a constant rate. */
const H264 = [...phoneH264Args(25), '-preset', 'fast', '-crf', '27', '-movflags', '+faststart'];

/** Recordings are at most this wide: what the MP4 needs, and Playwright's encoder keeps up with a loaded host. */
export const RECORD_MAX_WIDTH = 960;

/** The recording size for a viewport: its own size, scaled down to `RECORD_MAX_WIDTH`, both sides even. */
export function recordSize(viewport: { width: number; height: number } | null | undefined): {
  width: number;
  height: number;
} {
  const { width, height } = viewport ?? { width: 1280, height: 720 };
  const scale = Math.min(1, RECORD_MAX_WIDTH / width);
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** A clip starts this long before the first input, so it opens on the screen the player acted on. */
export const CLIP_LEAD_S = 1;
/** A GIF is a preview: its first seconds only. The MP4 holds the whole journey. */
export const GIF_MAX_S = 15;

/**
 * Seconds into a recording where its clip starts: the first input less the lead. Before that a hosted build is only
 * loading. A recording with no input starts at 0.
 */
export function clipStart(recordingStartedAt: number, firstInputAt: number | undefined): number {
  if (firstInputAt === undefined) return 0;
  return Math.max(0, (firstInputAt - recordingStartedAt) / 1000 - CLIP_LEAD_S);
}

const seek = (startS: number) => (startS > 0 ? ['-ss', startS.toFixed(2)] : []);

/** Playwright's WebM recording from `startS` on, as a phone-playable MP4. */
export function mp4Args(webm: string, out: string, startS = 0): string[] {
  return [...seek(startS), '-i', webm, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', ...H264, out];
}

/** A 10 fps, 480 px wide GIF with its own palette, of the clip's first `GIF_MAX_S` seconds. */
export function gifArgs(video: string, out: string): string[] {
  return [
    '-t',
    String(GIF_MAX_S),
    '-i',
    video,
    '-vf',
    'fps=10,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse',
    out,
  ];
}

/**
 * Inputs side by side at one height: a tiled still for images, a stacked clip (shortest input wins) for videos, each
 * video from its own `startsS` so recordings begun at different moments line up. Reject a header-only video if a seek
 * leaves no frames for the stack.
 */
export function sideBySideArgs(inputs: string[], out: string, video: boolean, startsS: number[] = []): string[] {
  const scaled = inputs.map((_, i) => `[${i}:v]scale=-2:${PANE_HEIGHT}[p${i}]`).join(';');
  const panes = inputs.map((_, i) => `[p${i}]`).join('');
  const filter =
    inputs.length === 1
      ? `[0:v]scale=-2:${PANE_HEIGHT}`
      : `${scaled};${panes}hstack=inputs=${inputs.length}${video ? ':shortest=1' : ''}`;
  return [
    ...inputs.flatMap((input, i) => [...seek(startsS[i] ?? 0), '-i', input]),
    '-filter_complex',
    filter,
    ...(video ? ['-abort_on', 'empty_output', ...H264] : ['-frames:v', '1']),
    out,
  ];
}

export function encodeGif(video: string, gif: string, binary = 'ffmpeg'): void {
  ffmpeg(binary, gifArgs(video, gif));
}

export function encodeMp4(webm: string, out: string, startS: number, binary = 'ffmpeg'): void {
  ffmpeg(binary, mp4Args(webm, out, startS));
}

/** Encode a review clip and reject an opening that is mostly spatially flat. */
export function encodeReviewClip(webm: string, out: string, startS: number, binary = 'ffmpeg', duration = 20): void {
  rmSync(out, { force: true });
  try {
    ffmpeg(binary, [...mp4Args(webm, out, startS).slice(0, -1), '-t', String(duration), out]);
    validateReviewClip(out, binary, duration > 20);
  } catch (error) {
    rmSync(out, { force: true });
    throw error;
  }
}

/** Reject recordings whose opening is mostly one flat colour. */
export function validateReviewClip(path: string, binary = 'ffmpeg', allowLong = false): void {
  if (!allowLong) {
    const duration = Number(
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', path],
        { encoding: 'utf8', timeout: FFMPEG_TIMEOUT_MS },
      ).trim(),
    );
    if (!Number.isFinite(duration) || duration > 20) throw new Error('review clip exceeds 20 seconds');
  }
  const pixels = execFileSync(
    binary,
    ['-loglevel', 'error', '-i', path, '-t', '2', '-vf', 'fps=5,scale=32:32,format=gray', '-f', 'rawvideo', 'pipe:1'],
    { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
  );
  const frameSize = 32 * 32;
  let flat = 0;
  const frames = Math.floor(pixels.length / frameSize);
  for (let i = 0; i < frames; i++) {
    const frame = pixels.subarray(i * frameSize, (i + 1) * frameSize);
    const mean = frame.reduce((sum, value) => sum + value, 0) / frameSize;
    const variance = frame.reduce((sum, value) => sum + (value - mean) ** 2, 0) / frameSize;
    if (variance < 20) flat++;
  }
  if (frames === 0 || flat / frames > 0.5) throw new Error('clip opening is mostly flat colour');
}

export function sideBySide(
  inputs: string[],
  out: string,
  video: boolean,
  binary = 'ffmpeg',
  startsS: number[] = [],
): void {
  if (inputs.length === 0) throw new Error('nothing to put side by side');
  ffmpeg(binary, sideBySideArgs(inputs, out, video, startsS));
}
