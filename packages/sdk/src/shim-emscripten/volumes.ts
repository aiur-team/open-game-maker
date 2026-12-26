import type { PlayerSettings } from '@ogm/contracts';

/** Set by an engine that can tell its music from its effects. */
export type SetVolumes = (music: number, effects: number) => void;

const level = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/** Such an engine scales each kind of sound itself, so the output only mutes. The others have one volume for both. */
export function applyVolumes(
  settings: PlayerSettings,
  output: { setVolume(settings: PlayerSettings): void },
  setVolumes?: SetVolumes,
): void {
  output.setVolume(setVolumes ? { ...settings, volume: 1 } : settings);
  setVolumes?.(level(settings.musicVolume ?? settings.volume), level(settings.volume));
}
