import type { ConfirmSetting } from './input.js';
import { readJson } from './library.js';
import { jsonObject } from './library-check.js';
import type { OgmFs, UpdateSettings } from './update.js';

export interface PlayerSettings extends UpdateSettings {
  confirmButton: ConfirmSetting;
  mute: boolean;
  volume: number;
}

export function openSettings(fs: OgmFs, root: string) {
  const directory = `${root}/data`;
  const path = `${directory}/player-settings.json`;
  const raw = jsonObject(readJson(fs, path, 64 * 1024)) ?? {};
  const settings: PlayerSettings = {
    confirmButton: raw.confirmButton === 'east' || raw.confirmButton === 'south' ? raw.confirmButton : 'auto',
    mute: raw.mute === true,
    volume: typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : 0.8,
    autoDownload: raw.autoDownload !== false,
    installOnStart: raw.installOnStart !== false,
  };
  return {
    settings,
    save(patch: Partial<PlayerSettings>) {
      const next = { ...settings, ...patch };
      fs.mkdirp(directory);
      fs.writeAtomic(path, JSON.stringify({ ...raw, ...next }));
      Object.assign(settings, next);
    },
  };
}
