import { useEffect, useState } from 'react';
import { changedEvent, loadVoicePreferences, type VoicePreferences } from './settings';

export function useVoicePreferences() {
  const [preferences, setPreferences] = useState(loadVoicePreferences);
  useEffect(() => {
    const changed = (event: Event) => setPreferences((event as CustomEvent<VoicePreferences>).detail);
    const stored = () => setPreferences(loadVoicePreferences());
    window.addEventListener(changedEvent, changed);
    window.addEventListener('storage', stored);
    return () => {
      window.removeEventListener(changedEvent, changed);
      window.removeEventListener('storage', stored);
    };
  }, []);
  return preferences;
}
