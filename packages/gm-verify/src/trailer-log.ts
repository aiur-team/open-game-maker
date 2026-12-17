import { realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import type { TrailerCue } from './trailer-audio.js';

const MAX_CAPTURED_SONG_NOTES = 512;

type CapturedSong = {
  bpm: number;
  loopBars: number;
  tracks: Array<{
    instrument: string;
    sampler?: Record<string, string>;
    volumeDb?: number;
    pattern: Array<{ t: string; n: string; d: string; v?: number }>;
  }>;
};

export type SoundEvent =
  | {
      type: 'sample';
      timeMs: number;
      id: string;
      url: string;
      gain: number;
      rate: number;
      musicBus?: boolean;
      captureId?: number;
    }
  | { type: 'sample-stop'; timeMs: number; captureId: number }
  | {
      type: 'music';
      timeMs: number;
      id: string;
      url: string;
      gain: number;
      fade: number;
      loop?: [number, number];
      group?: string;
    }
  | { type: 'music-stop'; timeMs: number; fade: number }
  | { type: 'audio-stop'; timeMs: number }
  | { type: 'song'; timeMs: number; song: CapturedSong; gain: number }
  | { type: 'song-stop'; timeMs: number }
  | { type: 'music-gain'; timeMs: number; target: number; timeConstant: number }
  | { type: 'music-filter'; timeMs: number; frequency: number; timeConstant: number }
  | { type: 'music-duck'; timeMs: number; amount: number; timeConstant: number }
  | { type: 'synth'; timeMs: number; samples: number[]; gain: number; musicBus?: boolean };
export type SoundLog = { events: SoundEvent[]; unsupported: string[]; musicGain?: number };

/** Resolve only files from the game build that the local capture server actually served. */
function assetPath(root: string, origin: string, rawUrl: string): string {
  const url = new URL(rawUrl, origin);
  if (url.origin !== new URL(origin).origin) throw new Error(`audio asset is not on the game origin: ${url.origin}`);
  const base = realpathSync(root);
  const path = realpathSync(resolve(base, `.${decodeURIComponent(url.pathname)}`));
  if (!path.startsWith(base + sep) || !statSync(path).isFile())
    throw new Error('audio asset is outside the game build');
  return path;
}

function writeSynth(path: string, samples: number[]): void {
  if (
    !Array.isArray(samples) ||
    samples.length === 0 ||
    samples.length > 44100 * 30 ||
    samples.some((sample) => !Number.isFinite(sample))
  )
    throw new Error('invalid synthesized sound');
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(44100, 24);
  bytes.writeUInt32LE(88200, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, index) =>
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), 44 + index * 2),
  );
  writeFileSync(path, bytes);
}

/** Convert recorded requests into mixer cues, ending music when the game changes or stops it. */
export function soundLogCues(
  log: SoundLog,
  root: string,
  origin: string,
  duration: number,
  scratch = root,
): TrailerCue[] {
  if (log.unsupported.length)
    throw new Error(`unsupported captured audio: ${[...new Set(log.unsupported)].join(', ')}`);
  const events = [...log.events].sort((left, right) => left.timeMs - right.timeMs);
  const gainTargets = events.flatMap((event) =>
    event.type === 'music-gain'
      ? [{ time: event.timeMs / 1000, target: event.target, timeConstant: event.timeConstant }]
      : [],
  );
  const duckTargets = events.flatMap((event) =>
    event.type === 'music-duck'
      ? [{ time: event.timeMs / 1000, target: event.amount, timeConstant: event.timeConstant }]
      : [],
  );
  const cues: TrailerCue[] = [];
  let capturedSongNotes = 0;
  let lastMs = -1;
  for (const [i, event] of events.entries()) {
    if (!Number.isFinite(event.timeMs) || event.timeMs < lastMs || event.timeMs < 0 || event.timeMs > duration * 1000)
      throw new Error('sound events are outside the clip or out of order');
    lastMs = event.timeMs;
    if (
      event.type === 'music-stop' ||
      event.type === 'audio-stop' ||
      event.type === 'sample-stop' ||
      event.type === 'song-stop' ||
      event.type === 'music-gain' ||
      event.type === 'music-filter' ||
      event.type === 'music-duck'
    )
      continue;
    const time = event.timeMs / 1000;
    const stop = events.find(
      (candidate) =>
        (candidate.type === 'audio-stop' ||
          (candidate.type === 'sample-stop' && event.type === 'sample' && candidate.captureId === event.captureId) ||
          (candidate.type === 'song-stop' && event.type === 'song' && candidate.timeMs > event.timeMs)) &&
        candidate.timeMs >= event.timeMs,
    );
    const length = stop ? stop.timeMs / 1000 - time : undefined;
    if (event.type === 'song') {
      const songStop = events
        .slice(i + 1)
        .find(
          (candidate) =>
            (candidate.type === 'song-stop' && candidate.timeMs > event.timeMs) ||
            candidate.type === 'audio-stop' ||
            (candidate.type === 'song' && candidate !== event),
        );
      const end = Math.min(duration, songStop ? songStop.timeMs / 1000 : duration);
      const loopSeconds = (event.song.loopBars * 4 * 60) / event.song.bpm;
      if (!(loopSeconds > 0) || !Number.isFinite(loopSeconds)) throw new Error('invalid captured song tempo');
      for (const track of event.song.tracks) {
        if (track.instrument !== 'sampler' || !track.sampler)
          throw new Error('captured song contains an unsupported instrument');
        const roots = Object.entries(track.sampler)
          .map(([note, url]) => ({ note: midiNote(note), url }))
          .filter((sample): sample is { note: number; url: string } => sample.note !== null);
        if (!roots.length) throw new Error('captured song sampler has no playable note mappings');
        for (let iteration = 0, start = time; start < end; iteration += 1, start = time + iteration * loopSeconds) {
          for (const note of track.pattern) {
            if (++capturedSongNotes > MAX_CAPTURED_SONG_NOTES)
              throw new Error(`captured song exceeds ${MAX_CAPTURED_SONG_NOTES} trailer notes`);
            const noteNumber = midiNote(note.n);
            if (noteNumber === null) continue;
            const sampleRoot = roots.reduce((best, sample) =>
              Math.abs(sample.note - noteNumber) < Math.abs(best.note - noteNumber) ? sample : best,
            );
            const [bar, beat, sixteenth] = note.t.split(':').map(Number);
            const noteTime = start + (((bar ?? 0) * 4 + (beat ?? 0) + (sixteenth ?? 0) / 4) * 60) / event.song.bpm;
            if (noteTime >= end) continue;
            const noteLength = durationFor(note.d) * (60 / event.song.bpm);
            cues.push({
              file: assetPath(root, origin, sampleRoot.url),
              time: noteTime,
              gain: event.gain * (note.v ?? 1) * 10 ** ((track.volumeDb ?? 0) / 20),
              rate: 2 ** ((noteNumber - sampleRoot.note) / 12),
              length: Math.min(noteLength, end - noteTime),
              ...(log.musicGain === undefined
                ? {}
                : {
                    busGain: { initial: log.musicGain, targets: gainTargets },
                    duckGain: { initial: 1, targets: duckTargets },
                  }),
            });
          }
        }
      }
      continue;
    }
    if (event.type === 'synth') {
      if (length !== undefined && length <= 0) continue;
      const file = join(scratch, `synth-${i}.wav`);
      writeSynth(file, event.samples);
      cues.push({ file, time, gain: event.gain, ...(length === undefined ? {} : { length }) });
      continue;
    }
    const base = { file: assetPath(root, origin, event.url), time, gain: event.gain };
    if (event.type === 'sample') {
      if (length !== undefined && length <= 0) continue;
      cues.push({
        ...base,
        rate: event.rate,
        ...(length === undefined ? {} : { length }),
        ...(event.musicBus && log.musicGain !== undefined
          ? {
              busGain: { initial: log.musicGain, targets: gainTargets },
              duckGain: { initial: 1, targets: duckTargets },
            }
          : {}),
      });
    } else if (event.type === 'music') {
      const next = events
        .slice(i + 1)
        .find(
          (e): e is Extract<SoundEvent, { type: 'music' | 'music-stop' | 'audio-stop' }> =>
            (e.type === 'music' && (event.group === undefined || e.group !== event.group)) ||
            e.type === 'music-stop' ||
            e.type === 'audio-stop',
        );
      const stopAt = next?.type === 'audio-stop' ? next.timeMs / 1000 : (next?.timeMs ?? duration * 1000) / 1000;
      const end =
        next?.type === 'audio-stop' ? Math.min(duration, stopAt) : Math.min(duration, stopAt + (next?.fade ?? 0) * 2);
      if (end > time)
        cues.push({
          ...base,
          loop: true,
          length: end - time,
          fadeIn: event.fade,
          ...(event.loop ? { loopPoints: event.loop } : {}),
          ...(log.musicGain === undefined
            ? {}
            : {
                busGain: { initial: log.musicGain, targets: gainTargets },
                duckGain: { initial: 1, targets: duckTargets },
              }),
          ...(next && next.type !== 'audio-stop' ? { fadeOut: next.fade * 2 } : {}),
        });
    }
  }
  return cues;
}

function midiNote(value: string): number | null {
  const match = /^([A-G])([#b]?)(-?\d+)$/.exec(value);
  if (!match) return null;
  const pitch = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]!];
  return (Number(match[3]) + 1) * 12 + (pitch ?? 0) + (match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0);
}

function durationFor(notation: string): number {
  const match = /^([1-9]\d*)(n|t|\.)?$/.exec(notation);
  if (!match) return 0.5;
  const value = Number(match[1]);
  const base = match[2] === 't' ? (4 / value) * (2 / 3) : 4 / value;
  return match[2] === '.' ? base * 1.5 : base;
}
