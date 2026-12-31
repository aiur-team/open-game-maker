import { useEffect, useState } from 'react';
import type { PlayerSettings } from '@ogm/contracts/browser';

import { loadSettings, saveSettings } from '../editor/hud/settings';

export function usePlayerSettings() {
  const [settings, setSettings] = useState(loadSettings);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'ogm.settings' || event.key === null) setSettings(loadSettings());
    };
    // Another menu of this page: the loading menu can still be open over the running game's own (#3827).
    const syncHere = (event: Event) => setSettings((event as CustomEvent<PlayerSettings>).detail);
    window.addEventListener('storage', sync);
    window.addEventListener('ogm:player-settings', syncHere);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('ogm:player-settings', syncHere);
    };
  }, []);
  const update = (patch: Partial<PlayerSettings>) => {
    let latest = settings;
    try {
      if (localStorage.getItem('ogm.settings') !== null) latest = loadSettings();
    } catch {
      // Keep the in-memory settings when storage is unavailable.
    }
    setSettings(saveSettings({ ...latest, ...patch }));
  };
  return [settings, update] as const;
}
