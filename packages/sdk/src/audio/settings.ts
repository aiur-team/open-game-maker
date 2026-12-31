import type { AudioSettings } from './index.js';

export function normalizeSettings(settings: AudioSettings): AudioSettings {
  return {
    mute: settings.mute,
    volume: Math.max(0, Math.min(1, settings.volume)),
    musicVolume: Math.max(0, Math.min(1, settings.musicVolume ?? settings.volume)),
  };
}
