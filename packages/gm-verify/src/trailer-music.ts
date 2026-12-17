import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';

import { z } from 'zod';

const segmentSchema = z.strictObject({
  source: z.string().min(1),
  start: z.number().nonnegative(),
  end: z.number().positive(),
  sourceStart: z.number().nonnegative(),
  bpm: z.number().positive().optional(),
  phraseBeats: z.number().int().min(2).optional(),
  crossfade: z.number().positive().optional(),
});
export type MusicSegment = z.infer<typeof segmentSchema>;

const musicRecordSchema = z.strictObject({
  version: z.literal(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  segments: z.array(segmentSchema),
});

// The muxer and ffprobe can round durations to different time bases.
const TIME_SLACK = 0.001;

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
  const sha256 = createHash('sha256').update(readFileSync(video)).digest('hex');
  writeFileSync(path, JSON.stringify({ version: 1, sha256, segments: parsed }, null, 2) + '\n');
  return path;
}

export function checkTrailerMusic(video: string, sha256: string, duration: number): string | undefined {
  const path = musicRecordPath(video);
  const name = basename(path);
  if (!existsSync(path)) return `${name} is missing; capture or assemble the trailer again`;
  try {
    const record = musicRecordSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    if (record.sha256 !== sha256) return `${name} records a different video; capture or assemble the trailer again`;
    return discontinuity(record.segments, duration);
  } catch {
    return `${name} is unreadable; capture or assemble the trailer again`;
  }
}
