import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

import { clearAway, FOCUS_POLL_MS, readAway, scopedAway, storageKey, writeAway, type AwayScope } from './away-storage';
import { useAwayEvents } from './use-away-events';
export { FOCUS_POLL_MS, readAway, type AwayScope, type AwaySnapshot } from './away-storage';

import type { GameFrameController } from '../../features/editor/frame';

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

type AwayPauseOptions = {
  /** The running play frame; undefined while editing or before the game is ready. */
  frame: GameFrameController | undefined;
  /** Empty for play sessions that pause without storing an away state. */
  gameId: string;
  playerId?: string;
  buildId: string | undefined;
  /** Solo play keeps a snapshot for a reload; a room restores from the room instead. */
  solo: boolean;
  menuOpen: boolean;
  captureSaves?: boolean;
  scope?: AwayScope;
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
  scope,
}: AwayPauseOptions) {
  const key = storageKey(gameId, playerId);
  const scopeUser = scope?.userId;
  const scopeBranch = scope?.branch;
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
    | {
        key: string;
        buildId: string | undefined;
        frame: GameFrameController | undefined;
        userId?: string;
        branch?: string;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    active.current = { key, buildId, frame, userId: scopeUser, branch: scopeBranch };
    return () => {
      active.current = undefined;
    };
  }, [key, buildId, frame, scopeUser, scopeBranch]);

  useEffect(() => {
    const restoreKey = `${key}\n${buildId}\n${scopeUser}\n${scopeBranch}`;
    if (!gameId || !frame || buildId === undefined || !solo || restoredFor.current === restoreKey) return;
    restoredFor.current = restoreKey;
    const snapshot = readAway(
      gameId,
      buildId,
      playerId,
      scopeUser === undefined ? undefined : { userId: scopeUser, branch: scopeBranch ?? '' },
    );
    restoredSave.current = snapshot?.save;
    latestSave.current = snapshot?.save;
    awaitingPersistence.current = Boolean(snapshot?.save);
    if (!snapshot) return;
    away.current = true;
    frame.pause();
    openMenuRef.current();
  }, [buildId, frame, gameId, key, playerId, solo, scopeUser, scopeBranch]);

  useEffect(() => {
    if (wasOpen.current && !menuOpen) {
      away.current = false;
      releaseHold?.();
      restoredSave.current = undefined;
      // A menu can close before the game is there to read what this tab kept for it.
      if (frame && !awaitingPersistence.current) clearAway(key);
    }
    wasOpen.current = menuOpen;
  }, [frame, key, menuOpen, releaseHold]);

  useEffect(() => {
    if (!frame || buildId === undefined || !captureSaves) return;
    const observe = frame.observeSaveWrite ?? frame.onSaveWrite;
    return observe(({ saveSchemaVersion, data }) => {
      if (restoredSave.current) return;
      latestSave.current = { saveSchemaVersion, data };
      if ((away.current || awaitingPersistence.current) && solo)
        writeAway(key, scopedAway(buildId, latestSave.current, scopeUser, scopeBranch));
    });
  }, [buildId, captureSaves, frame, key, solo, scopeUser, scopeBranch]);

  useAwayEvents({
    frame,
    buildId,
    gameId,
    key,
    solo,
    scopeUser,
    scopeBranch,
    away,
    latestSave,
    awaitingPersistence,
    requestRoomPauseRef,
    openMenuRef,
    releaseHold,
  });
  const isActiveFrame = useCallback(() => {
    const current = active.current;
    return (
      current?.key === key &&
      current.buildId === buildId &&
      current.frame === frame &&
      current.userId === scopeUser &&
      current.branch === scopeBranch
    );
  }, [buildId, frame, key, scopeUser, scopeBranch]);
  const onSaveSnapshot = useCallback(
    (save: SaveData<unknown>) => {
      if (!isActiveFrame() || !solo || buildId === undefined) return;
      // A bridge-confirmed snapshot replaces the local recovery state even while the cloud write is pending.
      const current = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      restoredSave.current = undefined;
      latestSave.current = current;
      awaitingPersistence.current = true;
      writeAway(key, scopedAway(buildId, current, scopeUser, scopeBranch));
    },
    [buildId, isActiveFrame, key, solo, scopeUser, scopeBranch],
  );
  const onSavePersisted = useCallback(
    (save: SaveData<unknown>, restored = false) => {
      if (!isActiveFrame() || (!awaitingPersistence.current && !restored)) return;
      const current = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      if (restored) {
        latestSave.current = current;
        if (away.current && solo && buildId !== undefined)
          writeAway(key, scopedAway(buildId, current, scopeUser, scopeBranch));
      } else if (
        current.data !== latestSave.current?.data &&
        (isSaveBytes(current.data) || JSON.stringify(current) !== JSON.stringify(latestSave.current))
      ) {
        return;
      }
      awaitingPersistence.current = false;
      if (!away.current) clearAway(key);
    },
    [buildId, isActiveFrame, key, solo, scopeUser, scopeBranch],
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
