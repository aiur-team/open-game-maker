import { useState, useSyncExternalStore } from 'react';

import { usePlayerSettings } from '../features/settings/usePlayerSettings';
import { getVolume, onChange, setMuted, setVolume, status } from '../lib/sound';

/** The app's own volume and Mute, and the editor menu's. */
export function useMenuSound() {
  const sound = useSyncExternalStore(onChange, status);
  const [volume, setLocalVolume] = useState(getVolume);
  const [player, updatePlayer] = usePlayerSettings();
  const changeVolume = (next: number) => {
    setLocalVolume(next);
    setVolume(next);
  };
  const editorSound = {
    volume,
    muted: sound === 'off' || player.mute,
    onVolume: changeVolume,
    // The game and the songs in the editor follow the player's own Mute, the app's music this one (#4428).
    onMute: (mute: boolean) => {
      setMuted(mute);
      updatePlayer({ mute });
    },
  };
  return { sound, volume, changeVolume, editorSound };
}
