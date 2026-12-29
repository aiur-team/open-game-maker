import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { FfmpegMissingError, hasFfmpeg } from './capture.js';
import type { TrailerMenus } from './trailer-menus.js';
import { checkTrailerMusic, type FindSong } from './trailer-music.js';

/** A game ships exactly one trailer, 16:9 landscape; the record beside it says which frames the capture saw in play. */
export const TRAILER_FILE = 'trailer-landscape.mp4';
export const TRAILER_SIZE = { width: 1280, height: 720 } as const;
export const TRAILER_RECORD = 'trailer-landscape.frames.json';
/** The 9:16 phone review cut; it is never published beside the trailer. */
export const PORTRAIT_FILE = 'trailer-portrait.mp4';
export const PORTRAIT_SIZE = { width: 720, height: 1280 } as const;
const SECONDS = { min: 15, max: 30 };
// AAC packet boundaries and MP4 time bases can round the end of the last frame.
const SECONDS_SLACK = 0.1;
/** Kevin's arc (preference trailer-arc): premise lines and the closing line stay short; feature overlays are 1–2 words. */
const LINE_WORDS = 6;
const FEATURE_WORDS = 2;

const trailerRecordSchema = z.object({
  video: z.literal(TRAILER_FILE),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  fps: z.number().int().positive(),
  menus: z.object({ selectors: z.array(z.string()), routes: z.array(z.string()) }),
  scenes: z
    .array(
      z.object({
        scenario: z.string().nullable(),
        seconds: z.number().positive(),
        frames: z.number().int().positive(),
        inPlay: z.number().int().nonnegative(),
        kind: z.enum(['story', 'choice']).optional(),
        overlay: z.string().trim().min(1).optional(),
      }),
    )
    .min(1),
});
export type TrailerRecord = z.infer<typeof trailerRecordSchema>;

/** Capture aborts on a menu frame, so every recorded frame was in play. */
export function trailerRecord(
  video: Buffer,
  fps: number,
  menus: TrailerMenus,
  script: { scenario?: string; seconds: number }[],
): TrailerRecord {
  return {
    video: TRAILER_FILE,
    sha256: createHash('sha256').update(video).digest('hex'),
    fps,
    menus,
    scenes: script.map((scene) => {
      const frames = Math.round(scene.seconds * fps);
      return { scenario: scene.scenario ?? null, seconds: scene.seconds, frames, inPlay: frames };
    }),
  };
}

type Probe = {
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    profile?: string;
    level?: number;
    pix_fmt?: string;
    duration?: string;
  }[];
  format?: { duration?: string };
};

/** Check top-level MP4 boxes without mistaking matching bytes inside media for box headers. */
function hasFaststart(bytes: Buffer): boolean {
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    let size = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > bytes.length) return false;
      const large = bytes.readBigUInt64BE(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      size = Number(large);
      header = 16;
    } else if (size === 0) size = bytes.length - offset;
    if (size < header || offset + size > bytes.length) return false;
    if (type === 'moov') return true;
    if (type === 'mdat') return false;
    offset += size;
  }
  return false;
}

/** A pick reads in a moment; what it changes is the point. */
const CHOICE_SECONDS = 2;

const words = (text: string) => text.trim().split(/\s+/u).length;

/**
 * Frames outside play are allowed only in the arc's premise: story scenes from the game's intro, each carrying its
 * line, opening the trailer and filling at most half of it; and in choice scenes: a pick that shapes the play (a
 * character), short and followed at once by the play it leads to. Every other scene is gameplay, every frame in play.
 */
export function arcFailures(scenes: TrailerRecord['scenes']): string[] {
  const failures: string[] = [];
  const opening = scenes.findIndex((scene) => scene.kind !== 'story');
  const total = scenes.reduce((sum, scene) => sum + scene.frames, 0);
  const story = scenes.filter((scene) => scene.kind === 'story').reduce((sum, scene) => sum + scene.frames, 0);
  if (opening === -1) failures.push('every scene is story; the premise opens a gameplay trailer');
  else if (story * 2 > total)
    failures.push('story scenes fill more than half the trailer; trailers are mostly gameplay');
  for (const [index, scene] of scenes.entries()) {
    const name = `scene ${index + 1}${scene.scenario ? ` (${scene.scenario})` : ''}`;
    const line = scene.kind === 'story' || index === scenes.length - 1;
    if (scene.kind === 'story') {
      if (opening !== -1 && index > opening)
        failures.push(`${name} is story after gameplay; story scenes open the trailer with the premise`);
      if (!scene.overlay) failures.push(`${name} is story without its premise line`);
    } else if (scene.kind === 'choice') {
      if (scene.seconds > CHOICE_SECONDS)
        failures.push(`${name} stays on a choice for ${scene.seconds} s; cut to its effect within ${CHOICE_SECONDS} s`);
      if (!scenes[index + 1] || scenes[index + 1]!.kind)
        failures.push(`${name} is a choice without the play it leads to; follow it with gameplay`);
    } else if (scene.inPlay !== scene.frames)
      failures.push(
        `${name} shows a menu in ${scene.frames - scene.inPlay} of ${scene.frames} frames; trailers are gameplay only`,
      );
    const limit = line ? LINE_WORDS : FEATURE_WORDS;
    if (scene.overlay && words(scene.overlay) > limit)
      failures.push(`${name} overlay "${scene.overlay}" runs over ${limit} words`);
  }
  return failures;
}

/** Every reason the media directory breaks the trailer standard; empty when it passes. */
export function checkTrailer(
  dir: string,
  menus: TrailerMenus,
  findSong: FindSong = () => undefined,
  ffprobe = 'ffprobe',
): string[] {
  const failures: string[] = [];
  const files = existsSync(dir) ? readdirSync(dir) : [];
  for (const file of files)
    if (/^trailer.*\.(mp4|m4v|mov|webm|mkv)$/iu.test(file) && file !== TRAILER_FILE)
      failures.push(`${file} is a second trailer; a game ships only ${TRAILER_FILE}`);
  const video = join(dir, TRAILER_FILE);
  if (!files.includes(TRAILER_FILE)) return [...failures, `${TRAILER_FILE} is missing from ${dir}`];

  if (!hasFfmpeg(ffprobe)) throw new FfmpegMissingError(ffprobe);
  let probe: Probe;
  try {
    probe = JSON.parse(
      execFileSync(
        ffprobe,
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_type,codec_name,width,height,profile,level,pix_fmt,duration:format=duration',
          '-of',
          'json',
          video,
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    ) as Probe;
  } catch {
    return [...failures, `${TRAILER_FILE} is not a readable video; capture the trailer again with gm trailer`];
  }
  const videoBytes = readFileSync(video);
  if (!hasFaststart(videoBytes)) failures.push(`${TRAILER_FILE} must place moov before mdat (faststart)`);
  const streams = probe.streams ?? [];
  const picture = streams.find((stream) => stream.codec_type === 'video');
  const sound = streams.find((stream) => stream.codec_type === 'audio');
  if (!picture) failures.push(`${TRAILER_FILE} has no video stream`);
  else {
    const { width = 0, height = 0 } = picture;
    if (width * 9 !== height * 16) failures.push(`${TRAILER_FILE} is ${width}×${height}, not 16:9 landscape`);
    else if (width !== TRAILER_SIZE.width || height !== TRAILER_SIZE.height)
      failures.push(`${TRAILER_FILE} is ${width}×${height}, not ${TRAILER_SIZE.width}×${TRAILER_SIZE.height}`);
    if (picture.codec_name !== 'h264') failures.push(`${TRAILER_FILE} video is ${picture.codec_name}, not H.264`);
    else {
      if (picture.profile !== 'Main') failures.push(`${TRAILER_FILE} must use H.264 Main profile`);
      if (!picture.level || picture.level > 41) failures.push(`${TRAILER_FILE} must use H.264 level 4.1 or lower`);
      if (picture.pix_fmt !== 'yuv420p') failures.push(`${TRAILER_FILE} must use yuv420p`);
    }
  }
  if (sound?.codec_name !== 'aac')
    failures.push(`${TRAILER_FILE} ${sound ? `audio is ${sound.codec_name}, not AAC` : 'has no AAC audio'}`);
  const pictureDuration = Number(picture?.duration);
  const audioDuration = Number(sound?.duration);
  if (
    sound?.codec_name === 'aac' &&
    Number.isFinite(pictureDuration) &&
    (!Number.isFinite(audioDuration) || audioDuration + SECONDS_SLACK < pictureDuration)
  )
    failures.push(`${TRAILER_FILE} audio must cover the full picture`);
  const duration = Number(probe.format?.duration);
  if (!Number.isFinite(duration) || duration < SECONDS.min - SECONDS_SLACK || duration > SECONDS.max + SECONDS_SLACK)
    failures.push(
      `${TRAILER_FILE} runs ${probe.format?.duration ?? 'an unknown length'} s; a trailer runs ${SECONDS.min}–${SECONDS.max} s`,
    );

  const sha256 = createHash('sha256').update(videoBytes).digest('hex');
  if (sound)
    failures.push(
      ...checkTrailerMusic(video, sha256, Number.isFinite(pictureDuration) ? pictureDuration : duration, findSong),
    );

  const recordPath = join(dir, TRAILER_RECORD);
  if (!existsSync(recordPath))
    return [...failures, `${TRAILER_RECORD} is missing; capture the trailer with gm trailer`];
  let record: TrailerRecord;
  try {
    record = trailerRecordSchema.parse(JSON.parse(readFileSync(recordPath, 'utf8')));
  } catch {
    return [...failures, `${TRAILER_RECORD} is unreadable; capture the trailer again with gm trailer`];
  }
  if (record.sha256 !== sha256)
    failures.push(`${TRAILER_RECORD} records a different video; capture the trailer again with gm trailer`);
  failures.push(...arcFailures(record.scenes));
  const unseen = [
    ...menus.selectors.filter((selector) => !record.menus.selectors.includes(selector)),
    ...menus.routes.filter((route) => !record.menus.routes.includes(route)),
  ];
  if (unseen.length)
    failures.push(`the capture predates the manifest's menu markers (${unseen.join(', ')}); capture the trailer again`);
  return failures;
}
