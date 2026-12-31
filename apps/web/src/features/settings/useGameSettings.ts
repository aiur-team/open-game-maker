import { useEffect, useMemo, useState } from 'react';
import { readControllerLayout, type ControllerLayout, type PlayerSettings } from '@ogm/contracts/browser';

import { loadSettings } from '../editor/hud/settings';
import { usePlayerSettings } from './usePlayerSettings';

const key = (gameId: string) => `ogm.game-text-scale.${gameId}`;
const layoutKey = (gameId: string) => `ogm.controller.${gameId}`;
/** A change of one game's own settings, for every menu of this page. */
const CHANGED = 'ogm:game-settings';
type Change = { gameId: string; change: Partial<PlayerSettings> };

/** A game's own text size (its Accessibility menu); 1 until the player changes it. Never the app's scale. */
export function loadGameTextScale(gameId: string): number {
  try {
    const value = Number(localStorage.getItem(key(gameId)));
    return Number.isFinite(value) && value >= 0.75 && value <= 2 ? value : 1;
  } catch {
    return 1;
  }
}

/** The player's controller layout for one game (core #3402), or none for the game's own controls. */
export function loadControllerLayout(gameId: string): ControllerLayout | undefined {
  try {
    return readControllerLayout(JSON.parse(localStorage.getItem(layoutKey(gameId)) ?? 'null'));
  } catch {
    return undefined;
  }
}

function storeControllerLayout(gameId: string, layout: ControllerLayout | undefined): void {
  try {
    if (layout) localStorage.setItem(layoutKey(gameId), JSON.stringify(layout));
    else localStorage.removeItem(layoutKey(gameId));
  } catch {
    /* Storage is optional. */
  }
}

/** The settings a game's host receives before its pause menu mounts. */
export function loadGameSettings(gameId: string): PlayerSettings {
  return { ...loadSettings(), textScale: loadGameTextScale(gameId), controllerLayout: loadControllerLayout(gameId) };
}

/** Player settings for one game: shared settings, with the game's own text size and controller layout. */
export function useGameSettings(gameId: string) {
  const [shared, updateShared] = usePlayerSettings();
  const [textScale, setTextScale] = useState(() => loadGameTextScale(gameId));
  const [controllerLayout, setControllerLayout] = useState(() => loadControllerLayout(gameId));
  useEffect(() => {
    const sync = () => {
      setTextScale(loadGameTextScale(gameId));
      setControllerLayout(loadControllerLayout(gameId));
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === key(gameId) || event.key === layoutKey(gameId) || event.key === null) sync();
    };
    const onChanged = (event: Event) => {
      const { gameId: changed, change } = (event as CustomEvent<Change>).detail;
      if (changed !== gameId) return;
      if (change.textScale !== undefined) setTextScale(change.textScale);
      /* Present as undefined is Reset: the game's own controls. */
      if ('controllerLayout' in change) setControllerLayout(change.controllerLayout);
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CHANGED, onChanged);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CHANGED, onChanged);
    };
  }, [gameId]);
  const update = (all: Partial<PlayerSettings>) => {
    const { textScale: next, controllerLayout: layout, ...patch } = all;
    if (next !== undefined) {
      try {
        localStorage.setItem(key(gameId), String(next));
      } catch {
        /* Storage is optional. */
      }
    }
    if ('controllerLayout' in all) storeControllerLayout(gameId, layout);
    window.dispatchEvent(new CustomEvent<Change>(CHANGED, { detail: { gameId, change: all } }));
    if (Object.keys(patch).length) updateShared(patch);
  };
  const settings = useMemo(() => ({ ...shared, textScale, controllerLayout }), [shared, textScale, controllerLayout]);
  return [settings, update] as const;
}
