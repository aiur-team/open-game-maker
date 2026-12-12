import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';

/** How often play checks for a lost focus it gets no event for: the iOS app switcher while the game frame has focus. */
export const FOCUS_POLL_MS = 500;

export type AwayScope = { userId: string; branch: string };
export type AwaySnapshot = { buildId: string; userId?: string; branch?: string; save?: SaveData<unknown> };

function scopedAway(
  buildId: string,
  save: SaveData<unknown> | undefined,
  userId?: string,
  branch?: string,
): AwaySnapshot {
  return {
    buildId,
    ...(userId === undefined || branch === undefined ? {} : { userId, branch }),
    ...(save ? { save } : {}),
  };
}

const storageKey = (gameId: string) => `ogm.away.${gameId}`;

/** Track a background transition before the asynchronous game frame is mounted. */
export function useEarlyAwayHold(
  active: boolean,
  gameId: string,
  hold: { current: boolean },
  openMenu: () => void,
): void {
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
        if (sessionStorage.getItem(storageKey(gameId)) === null) writeAway(gameId, { buildId: '' });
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
  }, [active, gameId, hold]);
}

export function readAway(gameId: string, buildId: string, scope?: AwayScope): AwaySnapshot | undefined {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey(gameId)) ?? 'null');
    if (typeof value !== 'object' || value === null) return undefined;
    const snapshot = value as Partial<AwaySnapshot>;
    // A save from another build may not restore; the player then starts this build paused instead.
    if (snapshot.buildId !== buildId) return { buildId };
    if (scope && (!scope.userId || snapshot.userId !== scope.userId || snapshot.branch !== scope.branch))
      return { buildId };
    return { buildId, ...(snapshot.save ? { save: snapshot.save } : {}) };
  } catch {
    return undefined;
  }
}

function writeAway(gameId: string, snapshot: AwaySnapshot): void {
  try {
    const safe = snapshot.save && isSaveBytes(snapshot.save.data) ? { buildId: snapshot.buildId } : snapshot;
    sessionStorage.setItem(storageKey(gameId), JSON.stringify(safe));
  } catch {
    // A full or blocked store still pauses; only the reload restore is lost.
  }
}

function clearAway(gameId: string): void {
  try {
    sessionStorage.removeItem(storageKey(gameId));
  } catch {
    // Nothing was stored.
  }
}

type AwayPauseOptions = {
  /** The running play frame; undefined while editing or before the game is ready. */
  frame: GameFrameController | undefined;
  /** Empty for play sessions that pause without storing an away state. */
  gameId: string;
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
  buildId,
  solo,
  menuOpen,
  openMenu,
  requestRoomPause,
  releaseHold,
  captureSaves = true,
  scope,
}: AwayPauseOptions): { onSavePersisted(save: SaveData<unknown>, restored?: boolean): void; resetAway(): void } {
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
        gameId: string;
        buildId: string | undefined;
        frame: GameFrameController | undefined;
        userId?: string;
        branch?: string;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    active.current = { gameId, buildId, frame, userId: scopeUser, branch: scopeBranch };
    return () => {
      active.current = undefined;
    };
  }, [gameId, buildId, frame, scopeUser, scopeBranch]);

  useEffect(() => {
    const key = `${gameId}\n${buildId}\n${scopeUser}\n${scopeBranch}`;
    if (!gameId || !frame || buildId === undefined || !solo || restoredFor.current === key) return;
    restoredFor.current = key;
    const snapshot = readAway(
      gameId,
      buildId,
      scopeUser === undefined ? undefined : { userId: scopeUser, branch: scopeBranch ?? '' },
    );
    restoredSave.current = snapshot?.save;
    latestSave.current = snapshot?.save;
    awaitingPersistence.current = Boolean(snapshot?.save);
    if (!snapshot) return;
    away.current = true;
    frame.pause();
    openMenuRef.current();
  }, [buildId, frame, gameId, solo, scopeUser, scopeBranch]);

  useEffect(() => {
    if (wasOpen.current && !menuOpen) {
      away.current = false;
      releaseHold?.();
      restoredSave.current = undefined;
      if (!awaitingPersistence.current) clearAway(gameId);
    }
    wasOpen.current = menuOpen;
  }, [gameId, menuOpen, releaseHold]);

  useEffect(() => {
    if (!frame || buildId === undefined || !captureSaves) return;
    const observe = frame.observeSaveWrite ?? frame.onSaveWrite;
    return observe(({ saveSchemaVersion, data }) => {
      if (restoredSave.current) return;
      latestSave.current = { saveSchemaVersion, data };
      if ((away.current || awaitingPersistence.current) && solo)
        writeAway(gameId, scopedAway(buildId, latestSave.current, scopeUser, scopeBranch));
    });
  }, [buildId, captureSaves, frame, gameId, solo, scopeUser, scopeBranch]);

  useEffect(() => {
    if (!frame || buildId === undefined) return;
    const keep = () => {
      if (gameId && solo) writeAway(gameId, scopedAway(buildId, latestSave.current, scopeUser, scopeBranch));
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
        if (!awaitingPersistence.current) clearAway(gameId);
      }
    };
  }, [buildId, frame, gameId, solo, scopeUser, scopeBranch]);
  const onSavePersisted = useCallback(
    (save: SaveData<unknown>, restored = false) => {
      if (
        !active.current ||
        active.current.gameId !== gameId ||
        active.current.buildId !== buildId ||
        active.current.frame !== frame ||
        active.current.userId !== scopeUser ||
        active.current.branch !== scopeBranch
      )
        return;
      if (!awaitingPersistence.current && !restored) return;
      const current = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      if (restored) {
        latestSave.current = current;
        if (away.current && solo && buildId !== undefined)
          writeAway(gameId, scopedAway(buildId, current, scopeUser, scopeBranch));
      } else if (
        current.data !== latestSave.current?.data &&
        (isSaveBytes(current.data) || JSON.stringify(current) !== JSON.stringify(latestSave.current))
      ) {
        return;
      }
      awaitingPersistence.current = false;
      if (!away.current) clearAway(gameId);
    },
    [buildId, frame, gameId, solo, scopeUser, scopeBranch],
  );
  const resetAway = useCallback(() => {
    away.current = false;
    restoredSave.current = undefined;
    latestSave.current = undefined;
    awaitingPersistence.current = false;
    clearAway(gameId);
  }, [gameId]);
  return { onSavePersisted, resetAway };
}
