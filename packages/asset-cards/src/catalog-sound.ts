import type { ResolvedCard } from './types.js';

type Audio = NonNullable<ResolvedCard['audio']>;

/** What was measured in an audio file: its length and loop in seconds, its level in LUFS and dBFS. */
export type CatalogAudio = {
  durationSeconds?: number;
  sound?: { lufs?: number | null; peak: number; loopable?: boolean; loop?: [number, number] };
};

type MeasuredAudio = Pick<Audio, 'duration_s' | 'loudness_lufs' | 'loopable' | 'loop_points'> & { peak_dbfs?: number };

export function catalogAudio(audio: MeasuredAudio | undefined): CatalogAudio {
  if (!audio) return {};
  const { duration_s: durationSeconds, loudness_lufs: lufs, peak_dbfs: peak, loopable, loop_points: loop } = audio;
  if (peak === undefined) return { durationSeconds };
  return {
    durationSeconds,
    sound: {
      ...(lufs === undefined ? {} : { lufs }),
      peak,
      ...(typeof loopable === 'boolean' ? { loopable } : {}),
      ...(loop ? { loop: [loop.start_s, loop.end_s] } : {}),
    },
  };
}
