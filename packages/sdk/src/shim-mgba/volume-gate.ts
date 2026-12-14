import type { PlayerSettings } from '@ogm/contracts';

/** Apply OGM mute and volume to the emulator's output, holding the level until the core has started. */
export function createVolumeGate(getEngine: () => { setVolume(volume: number): void } | undefined) {
  let level: number | undefined;
  let started = false;
  const apply = () => {
    if (started && level !== undefined) getEngine()?.setVolume(level);
  };
  return {
    setSettings(settings: Pick<PlayerSettings, 'mute' | 'volume'>): void {
      level = settings.mute ? 0 : Math.min(1, Math.max(0, Number.isFinite(settings.volume) ? settings.volume : 1));
      apply();
    },
    started(): void {
      started = true;
      apply();
    },
  };
}
