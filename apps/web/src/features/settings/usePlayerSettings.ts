import { useEffect, useState } from 'react';
import type { PlayerSettings } from '@ogm/contracts/browser';

import { loadSettings, saveSettings } from '../editor/hud/settings';

export function usePlayerSettings() {
  const [settings, setSettings] = useState(loadSettings);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'ogm.settings' || event.key === null) setSettings(loadSettings());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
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
