import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import type { SaveData } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';

/** How often play checks for a lost focus it gets no event for: the iOS app switcher while the game frame has focus. */
export const FOCUS_POLL_MS = 500;

export type AwaySnapshot = { buildId: string; save?: SaveData<unknown> };

const storageKey = (gameId: string, playerId?: string) =>
  playerId === undefined ? `ogm.away.${gameId}` : `ogm.away.player.${JSON.stringify([playerId, gameId])}`;

/** Track a background transition before the asynchronous game frame is mounted. */
export function useEarlyAwayHold(
  active: boolean,
  gameId: string,
  hold: { current: boolean },
  openMenu: () => void,
  playerId?: string,
): void {
  const key = storageKey(gameId, playerId);
  const openRef = useRef(openMenu);
  openRef.current = openMenu;
  useLayoutEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') return;
      hold.current = true;
      openRef.current();
    };
    const onPageHide = () => {
      hold.current = true;
      openRef.current();
      if (!gameId) return;
      try {
        if (sessionStorage.getItem(key) === null) writeAway(key, { buildId: '' });
      } catch {
        // Storage is optional; the in-memory hold still applies.
      }
    };
    let hadFocus = document.hasFocus();
    const checkFocus = () => {
      const focused = document.hasFocus();
      if (hadFocus && !focused) {
        hold.current = true;
        openRef.current();
      }
      hadFocus = focused;
    };
    let blurCheck: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      clearTimeout(blurCheck);
      blurCheck = setTimeout(checkFocus, 0);
    };
    const poll = setInterval(checkFocus, FOCUS_POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onBlur);
    onVisibility();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onBlur);
      clearTimeout(blurCheck);
      clearInterval(poll);
    };
  }, [active, gameId, hold, key]);
}

export function readAway(gameId: string, buildId: string, playerId?: string): AwaySnapshot | undefined {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey(gameId, playerId)) ?? 'null');
    if (typeof value !== 'object' || value === null) return undefined;
    const snapshot = value as Partial<AwaySnapshot>;
    // A save from another build may not restore; the player then starts this build paused instead.
    if (snapshot.buildId !== buildId) return { buildId };
    return { buildId, ...(snapshot.save ? { save: snapshot.save } : {}) };
  } catch {
    return undefined;
  }
}

function writeAway(key: string, snapshot: AwaySnapshot): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // A full or blocked store still pauses; only the reload restore is lost.
  }
}

function clearAway(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}

type AwayPauseOptions = {
  /** The running play frame; undefined while editing or before the game is ready. */
  frame: GameFrameController | undefined;
  gameId: string;
  playerId?: string;
  buildId: string | undefined;
  /** Solo play keeps a snapshot for a reload; a room restores from the room instead. */
  solo: boolean;
  menuOpen: boolean;
  captureSaves?: boolean;
  openMenu(): void;
  requestRoomPause?(): void;
  releaseHold?(): void;
};

/**
 * Leaving play (the page hidden, unloaded, or the window losing focus) opens the pause menu exactly like the Menu
 * button, so the game stays paused on return until the player resumes. Solo play also keeps the game's latest
 * save in the tab's session store, so a tab the browser evicted in the background reloads to the same paused state.
 */
export function useAwayPause({
  frame,
  gameId,
  playerId,
  buildId,
  solo,
  menuOpen,
  openMenu,
  requestRoomPause,
  releaseHold,
  captureSaves = true,
}: AwayPauseOptions) {
  const key = storageKey(gameId, playerId);
  const away = useRef(false);
  /** The game and build already checked for a snapshot, so a re-render does not restore twice. */
  const restoredFor = useRef<string | undefined>(undefined);
  /**
   * The restored save is the game's state until the player resumes: the save the fresh game writes as it pauses
   * predates the restore, so saves are ignored until then and leaving again keeps the restored one.
   */
  const restoredSave = useRef<SaveData<unknown> | undefined>(undefined);
  const latestSave = useRef<SaveData<unknown> | undefined>(undefined);
  const awaitingPersistence = useRef(false);
  const wasOpen = useRef(menuOpen);
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;
  const requestRoomPauseRef = useRef(requestRoomPause);
  requestRoomPauseRef.current = requestRoomPause;
  const active = useRef<
    { key: string; buildId: string | undefined; frame: GameFrameController | undefined } | undefined
  >(undefined);
  useLayoutEffect(() => {
    active.current = { key, buildId, frame };
    return () => {
      active.current = undefined;
    };
  }, [key, buildId, frame]);

  useEffect(() => {
    const scope = `${key}\n${buildId}`;
    if (!frame || buildId === undefined || !solo || restoredFor.current === scope) return;
    restoredFor.current = scope;
    const snapshot = readAway(gameId, buildId, playerId);
    restoredSave.current = snapshot?.save;
    latestSave.current = snapshot?.save;
    awaitingPersistence.current = Boolean(snapshot?.save);
    if (!snapshot) return;
    away.current = true;
    frame.pause();
    openMenuRef.current();
  }, [buildId, frame, gameId, key, playerId, solo]);

  useEffect(() => {
    if (wasOpen.current && !menuOpen) {
      away.current = false;
      releaseHold?.();
      restoredSave.current = undefined;
      if (!awaitingPersistence.current) clearAway(key);
    }
    wasOpen.current = menuOpen;
  }, [key, menuOpen, releaseHold]);

  useEffect(() => {
    if (!frame || buildId === undefined || !captureSaves) return;
    const observe = frame.observeSaveWrite ?? frame.onSaveWrite;
    return observe(({ saveSchemaVersion, data }) => {
      if (restoredSave.current) return;
      latestSave.current = { saveSchemaVersion, data };
      if ((away.current || awaitingPersistence.current) && solo) writeAway(key, { buildId, save: latestSave.current });
    });
  }, [buildId, captureSaves, frame, key, solo]);

  useEffect(() => {
    if (!frame || buildId === undefined) return;
    const keep = () => {
      if (solo) writeAway(key, { buildId, ...(latestSave.current ? { save: latestSave.current } : {}) });
    };
    const leave = () => {
      away.current = true;
      keep();
      // React may not commit the menu while Safari is suspending the page.
      // Stop the frame synchronously, before asking React to show the menu.
      frame.pause();
      if (!solo) requestRoomPauseRef.current?.();
      openMenuRef.current();
    };
    let hadFocus = document.hasFocus();
    const checkFocus = () => {
      const focused = document.hasFocus();
      // Only a change counts: a page that opened without focus (a background tab, a preview) is not leaving.
      if (hadFocus && !focused) leave();
      hadFocus = focused;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave();
    };
    if (document.visibilityState === 'hidden') leave();
    // A blur also fires when focus moves into the game frame; the deferred check tells the two apart.
    let blurCheck: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      blurCheck = setTimeout(checkFocus, 0);
    };
    const poll = setInterval(checkFocus, FOCUS_POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', leave);
    window.addEventListener('blur', onBlur);
    return () => {
      clearTimeout(blurCheck);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('blur', onBlur);
      // Play ended inside the app (edit mode, another screen): a later visit starts fresh. A reload never gets here.
      if (away.current) {
        away.current = false;
        releaseHold?.();
        if (!awaitingPersistence.current) clearAway(key);
      }
    };
  }, [buildId, frame, key, solo]);
  const isActiveFrame = useCallback(() => {
    const current = active.current;
    return current?.key === key && current.buildId === buildId && current.frame === frame;
  }, [buildId, frame, key]);
  const onSaveSnapshot = useCallback(
    (save: SaveData<unknown>) => {
      if (!isActiveFrame() || !solo || buildId === undefined) return;
      // A bridge-confirmed snapshot replaces the local recovery state even while the cloud write is pending.
      const current = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      restoredSave.current = undefined;
      latestSave.current = current;
      awaitingPersistence.current = true;
      writeAway(key, { buildId, save: current });
    },
    [buildId, isActiveFrame, key, solo],
  );
  const onSavePersisted = useCallback(
    (save: SaveData<unknown>) => {
      if (!isActiveFrame() || !awaitingPersistence.current) return;
      const current = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      if (JSON.stringify(current) !== JSON.stringify(latestSave.current)) return;
      awaitingPersistence.current = false;
      if (!away.current) clearAway(key);
    },
    [isActiveFrame, key],
  );
  const resetAway = useCallback(() => {
    away.current = false;
    restoredSave.current = undefined;
    latestSave.current = undefined;
    awaitingPersistence.current = false;
    clearAway(key);
  }, [key]);
  return { onSaveSnapshot, onSavePersisted, resetAway };
}
