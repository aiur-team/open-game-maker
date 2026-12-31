/** What the catalogue measured in an audio file: its level in LUFS and dBFS, and where it loops, in seconds. */
export type AssetSound = { lufs?: number | null; peak: number; loopable?: boolean; loop?: [number, number] };

export type SoundKind = 'music' | 'sfx' | 'voice';

const PEAK_DB = -1.5;

/**
 * How many decibels `gm build assets` puts on a file: effects go by their peak, all else to -16 LUFS. The build limits a
 * track whose peaks are in the way; a preview stays under them, so it never clips.
 */
export function buildGainDb(kind: SoundKind, sound?: Pick<AssetSound, 'lufs' | 'peak'>): number {
  if (!sound) return 0;
  const room = PEAK_DB - sound.peak;
  if (kind === 'sfx') return Math.min(24, room);
  return sound.lufs == null ? room : Math.min(-16 - sound.lufs, room);
}
