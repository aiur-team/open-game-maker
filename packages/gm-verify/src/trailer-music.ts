import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';

import { z } from 'zod';

import { listenToTrailer } from './trailer-listen.js';

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const segmentSchema = z.strictObject({
  source: z.string().min(1),
  /** The complete song file; the check finds it by this and listens for it in the video. */
  sha256: sha256Schema,
  /** The named library a song outside the game comes from. */
  library: z.string().min(1).optional(),
  /** A song the game plays from notes or layers has no file of its own: gm trailer renders it beside the video. */
  rendered: z.literal(true).optional(),
  /** Playback speed, when the game does not play the file at its own. */
  rate: z.number().positive().optional(),
  loop: z.tuple([z.number().nonnegative(), z.number().positive()]).optional(),
  start: z.number().nonnegative(),
  end: z.number().positive(),
  sourceStart: z.number().nonnegative(),
  bpm: z.number().positive().optional(),
  phraseBeats: z.number().int().min(2).optional(),
  crossfade: z.number().positive().optional(),
});
export type MusicSegment = z.infer<typeof segmentSchema>;

const musicRecordSchema = z.strictObject({
  version: z.literal(2),
  sha256: sha256Schema,
  segments: z.array(segmentSchema),
});

// The muxer and ffprobe can round durations to different time bases.
const TIME_SLACK = 0.001;

/** Where the check looks a song up by its sha256; undefined when it is not there. */
export type FindSong = (sha256: string) => string | undefined;

export function sha256Of(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** The song `gm trailer` rendered itself, beside the video. */
export function renderedSongPath(video: string): string {
  return `${video.slice(0, -extname(video).length)}.song.m4a`;
}

function musicRecordPath(video: string): string {
  return `${video.slice(0, -extname(video).length)}.music.json`;
}

function discontinuity(segments: MusicSegment[], duration: number): string | undefined {
  const [first, second] = segments;
  if (!first || segments.length > 2) return 'music needs one continuous bed with at most one crossfade';
  const last = second ?? first;
  if (
    !Number.isFinite(duration) ||
    first.start > TIME_SLACK ||
    Math.abs(last.end - duration) > TIME_SLACK ||
    segments.some((segment) => segment.end <= segment.start)
  )
    return 'music bed must cover the full picture from time zero';
  if (first.crossfade !== undefined) return 'music bed starts with an unexpected crossfade';
  if (!second) return;
  if (
    !first.bpm ||
    !second.bpm ||
    !second.crossfade ||
    second.start <= first.start ||
    second.end <= first.end ||
    Math.abs(first.end - second.start - second.crossfade) > TIME_SLACK ||
    second.crossfade + TIME_SLACK < Math.max(60 / first.bpm, 60 / second.bpm)
  )
    return `music discontinuity at ${second.start}s: a track change or restart needs a crossfade of at least one beat`;
  if (first.source === second.source)
    return `music discontinuity at ${second.start}s: keep the current track playing through the cut`;
  const phraseSeconds = ((first.phraseBeats ?? 16) * 60) / first.bpm;
  const phrases = Math.round((second.start - first.start) / phraseSeconds);
  if (phrases < 1 || Math.abs(second.start - first.start - phrases * phraseSeconds) > TIME_SLACK)
    return `music discontinuity at ${second.start}s: the crossfade must start on a phrase boundary`;
}

/** Log the music operations used by the mixer and bind the record to the delivered MP4. */
export function writeTrailerMusic(video: string, duration: number, segments: MusicSegment[]): string {
  const parsed = z.array(segmentSchema).parse(segments);
  const failure = discontinuity(parsed, duration);
  if (failure) throw new Error(failure);
  const path = musicRecordPath(video);
  writeFileSync(path, JSON.stringify({ version: 2, sha256: sha256Of(video), segments: parsed }, null, 2) + '\n');
  return path;
}

/** Why a file cannot be the song under a trailer: a finished soundtrack passes as one track whatever it contains. */
export function songProblem(file: string, duration: number): string | undefined {
  try {
    const probe = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          ...['-v', 'error', '-show_entries', 'stream=codec_type:stream_disposition=attached_pic:format=duration'],
          ...['-of', 'json', file],
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    ) as {
      streams?: { codec_type?: string; disposition?: { attached_pic?: number } }[];
      format?: { duration?: string };
    };
    if (probe.streams?.some((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic))
      return 'has a picture, so it is a clip; use the song itself';
    if (Math.abs(Number(probe.format?.duration) - duration) <= 0.05)
      return 'lasts exactly as long as the video, so it is a finished soundtrack; use the complete song';
    return undefined;
  } catch {
    return 'is not a readable sound file';
  }
}

/** Every reason the finished video does not play one song under the whole picture, by its record and by ear. */
export function checkTrailerMusic(video: string, sha256: string, duration: number, findSong: FindSong): string[] {
  const path = musicRecordPath(video);
  const name = basename(path);
  if (!existsSync(path)) return [`${name} is missing; capture or assemble the trailer again`];
  let record: z.output<typeof musicRecordSchema>;
  try {
    const input = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown };
    if (input.version === 1) return [`${name} names no song file; capture or assemble the trailer again`];
    record = musicRecordSchema.parse(input);
  } catch {
    return [`${name} is unreadable; capture or assemble the trailer again`];
  }
  if (record.sha256 !== sha256) return [`${name} records a different video; capture or assemble the trailer again`];
  const failure = discontinuity(record.segments, duration);
  if (failure) return [failure];
  const beds: (MusicSegment & { file: string })[] = [];
  for (const segment of record.segments) {
    const rendered = segment.rendered ? renderedSongPath(video) : undefined;
    const file = rendered
      ? existsSync(rendered) && sha256Of(rendered) === segment.sha256
        ? rendered
        : undefined
      : findSong(segment.sha256);
    if (!file)
      return [
        `the song ${segment.source} (sha256 ${segment.sha256.slice(0, 12)}…) was not found, so the trailer cannot be ` +
          'judged; lock it in the game (gm assets use) or pass its file with --song',
      ];
    const wrong = segment.rendered ? undefined : songProblem(file, duration);
    if (wrong) return [`music discontinuity at ${segment.start}s: ${segment.source} ${wrong}`];
    beds.push({ ...segment, file });
  }
  try {
    return listenToTrailer(video, duration, beds);
  } catch (error) {
    return [`the trailer's music could not be decoded: ${error instanceof Error ? error.message : String(error)}`];
  }
}
