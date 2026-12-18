import { useEffect, useMemo, useState } from 'react';
import type { PlayerSettings } from '@ogm/contracts/browser';

import { loadSettings } from '../editor/hud/settings';
import { usePlayerSettings } from './usePlayerSettings';

const key = (gameId: string) => `ogm.game-text-scale.${gameId}`;

/** A game's own text size (its Accessibility menu); 1 until the player changes it. Never the app's scale. */
export function loadGameTextScale(gameId: string): number {
  try {
    const value = Number(localStorage.getItem(key(gameId)));
    return Number.isFinite(value) && value >= 0.75 && value <= 2 ? value : 1;
  } catch {
    return 1;
  }
}

/** The settings a game receives before its pause menu mounts. */
export function loadGameSettings(gameId: string): PlayerSettings {
  return { ...loadSettings(), textScale: loadGameTextScale(gameId) };
}

/** Player settings for one game: shared settings, with the game's own text size in place of the app's. */
export function useGameSettings(gameId: string) {
  const [shared, updateShared] = usePlayerSettings();
  const [textScale, setTextScale] = useState(() => loadGameTextScale(gameId));
  useEffect(() => {
    const sync = () => setTextScale(loadGameTextScale(gameId));
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === key(gameId) || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [gameId]);
  const update = ({ textScale: next, ...patch }: Partial<PlayerSettings>) => {
    if (next !== undefined) {
      setTextScale(next);
      try {
        localStorage.setItem(key(gameId), String(next));
      } catch {
        /* Storage is optional. */
      }
    }
    if (Object.keys(patch).length) updateShared(patch);
  };
  const settings = useMemo(() => ({ ...shared, textScale }), [shared, textScale]);
  return [settings, update] as const;
}
