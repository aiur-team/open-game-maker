import { execFileSync } from 'node:child_process';

import { ffmpeg } from './capture.js';
import type { TrailerCue } from './trailer-audio.js';
import { soundLogCues, type SoundEvent, type SoundLog } from './trailer-log.js';
import { sha256Of, songProblem, type MusicSegment } from './trailer-music.js';

export type SoundtrackOptions = { bpm?: number; musicStart?: number; musicId?: string };

type SoundtrackEvent = Extract<SoundEvent, { type: 'music' | 'song' | 'sample' }>;
export type CapturedSoundtrack = {
  source: string;
  log: SoundLog;
  bpm?: number;
};

export class SoundtrackTooShortError extends Error {
  constructor() {
    super('soundtrack does not cover the trailer; select a longer track or an earlier downbeat');
  }
}

/** Capture one score selection, including every layer of a game-authored multi-stem track. */
export function capturedSoundtrack(log: SoundLog, id?: string): CapturedSoundtrack | undefined {
  const events = [...log.events].sort((a, b) => a.timeMs - b.timeMs);
  const main = events.find(
    (event): event is SoundtrackEvent =>
      (event.type === 'music' ||
        event.type === 'song' ||
        (id !== undefined && event.type === 'sample' && event.musicBus === true)) &&
      event.gain > 0 &&
      (id === undefined || (event.type !== 'song' && event.id === id)),
  );
  if (!main) return undefined;
  const tracks: SoundtrackEvent[] =
    main.type === 'music' && main.group !== undefined
      ? events.filter(
          (event): event is Extract<SoundtrackEvent, { type: 'music' }> =>
            event.type === 'music' && event.group === main.group && event.gain > 0,
        )
      : [main];
  let musicGain = log.musicGain;
  for (const event of events) {
    if (event.timeMs > main.timeMs) break;
    if (event.type === 'music-gain') musicGain = event.target;
  }
  return {
    source: tracks.map((track) => (track.type === 'song' ? 'SDK sampler song' : track.id)).join(' + '),
    log: {
      events: tracks.map((track) => ({ ...track, timeMs: 0 })),
      unsupported: [],
      ...(musicGain === undefined ? {} : { musicGain }),
    },
    ...(main.type === 'song' ? { bpm: main.song.bpm } : {}),
  };
}

export function soundEffectLog(log: SoundLog): SoundLog {
  // Older game builds cannot identify which captured synth belonged to the music bus.
  const taggedSynth = log.events.some((event) => event.type === 'synth' && event.musicBus);
  return {
    unsupported: log.unsupported.filter(
      (reason) =>
        reason !== 'song contains a synthesized instrument' && !(taggedSynth && reason === 'synth on music bus'),
    ),
    events: log.events.filter(
      (event) =>
        event.type !== 'music' &&
        event.type !== 'song' &&
        (event.type !== 'sample' || !event.musicBus) &&
        (event.type !== 'synth' || !event.musicBus),
    ),
  };
}

function audioDuration(file: string): number {
  return Number(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {
      encoding: 'utf8',
      timeout: 5_000,
    }).trim(),
  );
}

export function soundtrackCues(
  score: CapturedSoundtrack,
  root: string,
  origin: string,
  duration: number,
  sourceStart: number,
): TrailerCue[] {
  if (score.bpm !== undefined && sourceStart !== 0) throw new Error('--music-start only applies to a file track');
  const cues = soundLogCues(score.log, root, origin, duration).filter(
    (cue) => cue.gain * (cue.busGain?.initial ?? 1) > 0,
  );
  if (!cues.length) throw new Error('soundtrack has no audible cues');
  if (score.bpm !== undefined) return cues;
  return cues.map(({ loopPoints, ...cue }) => {
    const length = audioDuration(cue.file);
    if (!Number.isFinite(length)) throw new Error('ffprobe could not determine the soundtrack duration');
    if (
      loopPoints
        ? sourceStart >= loopPoints[1] || loopPoints[1] > length + 0.001
        : (length - sourceStart) / (cue.rate ?? 1) + 0.001 < duration
    )
      throw new SoundtrackTooShortError();
    return {
      ...cue,
      time: 0,
      fadeIn: undefined,
      length: duration,
      sourceStart,
      loop: Boolean(loopPoints),
      ...(loopPoints && { loopPoints }),
    };
  });
}

/** Name the song file under the trailer; a song played from notes or layers has none, so its rendered bed is kept. */
export function nameSong(
  soundtrack: { source: string; bpm?: number; cues: TrailerCue[] },
  bed: string,
  rendered: string,
  duration: number,
  lockedSong?: (id: string) => string | undefined,
): Pick<MusicSegment, 'source' | 'sha256' | 'rendered' | 'rate' | 'loop'> {
  const { source, cues } = soundtrack;
  const [track] = cues;
  if (!track || cues.length > 1 || soundtrack.bpm !== undefined) {
    ffmpeg('ffmpeg', ['-i', bed, '-c:a', 'aac', '-b:a', '160k', rendered]);
    return { source, sha256: sha256Of(rendered), rendered: true };
  }
  const wrong = songProblem(track.file, duration);
  if (wrong) throw new Error(`the soundtrack ${source} ${wrong}`);
  return {
    source,
    sha256: lockedSong?.(source) ?? sha256Of(track.file),
    ...(track.rate === undefined || track.rate === 1 ? {} : { rate: track.rate }),
    ...(track.loopPoints ? { loop: track.loopPoints } : {}),
  };
}

/** Round a picture cut once, from the absolute beat to the nearest video frame. */
export function snapTrailerCut(endFrame: number, fps: number, bpm: number): number {
  return Math.round((Math.round((endFrame * bpm) / (60 * fps)) * 60 * fps) / bpm);
}
