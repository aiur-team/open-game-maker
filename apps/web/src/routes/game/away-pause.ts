import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

import { clearAway, readAway, rememberStored, storageKey, type AwayScope } from './away-storage';
import { useAwayEvents } from './use-away-events';
import { useAwayNote } from './use-away-note';
import { useLeavingSave } from './use-leaving-save';
export { useEarlyAwayHold } from './early-away-hold';
export { readAway, type AwayScope, type AwaySnapshot } from './away-storage';

import type { GameFrameController } from '../../features/editor/frame';

type AwayPauseOptions = {
  /**
   * The running play frame; undefined while editing or before the game is ready, and for a slice or a snapshot run.
   * Those two keep no away save: reopening either starts from its link again.
   */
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
  /** Whether nothing of the app's own holds the game still. */
  mayResume?(): boolean;
};

/**
 * Leaving play (the page hidden or unloaded; never a desktop window losing focus) opens the pause menu exactly like the Menu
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
  mayResume,
  captureSaves = true,
  scope,
}: AwayPauseOptions) {
  const key = storageKey(gameId, playerId);
  const { userId: scopeUser, branch: scopeBranch } = scope ?? {};
  const away = useRef(false);
  const note = useAwayNote({ frame, key, buildId, solo, scopeUser, scopeBranch });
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
    restoredSave.current = snapshot?.inPlay === false ? undefined : snapshot?.save;
    latestSave.current = snapshot?.save;
    awaitingPersistence.current = Boolean(snapshot?.save);
    if (!snapshot || snapshot.inPlay === false) return;
    away.current = true;
    frame.pause();
    openMenuRef.current();
  }, [buildId, frame, gameId, key, playerId, solo, scopeUser, scopeBranch]);

  useEffect(() => {
    if (wasOpen.current && !menuOpen) {
      away.current = false;
      releaseHold?.();
      restoredSave.current = undefined;
      if (frame && !awaitingPersistence.current) clearAway(key); // Without a frame no game has read it yet.
    }
    wasOpen.current = menuOpen;
  }, [frame, key, menuOpen, releaseHold]);

  useEffect(() => {
    if (!frame || buildId === undefined || !captureSaves) return;
    const observe = frame.observeSaveWrite ?? frame.onSaveWrite;
    return observe(({ saveSchemaVersion, data }) => {
      if (restoredSave.current) return;
      latestSave.current = { saveSchemaVersion, data };
      if (away.current || awaitingPersistence.current) note.keep(latestSave.current);
    });
  }, [buildId, captureSaves, frame, note]);

  useLeavingSave({ frame, key, enabled: captureSaves && solo && gameId !== '', note, latestSave, restoredSave });
  useAwayEvents({
    frame,
    buildId,
    gameId,
    key,
    solo,
    note,
    away,
    latestSave,
    awaitingPersistence,
    requestRoomPauseRef,
    openMenuRef,
    releaseHold,
    mayResume,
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
      note.keep(current);
    },
    [buildId, isActiveFrame, note, solo],
  );
  const onSavePersisted = useCallback(
    (save: SaveData<unknown>, restored = false) => {
      if (!isActiveFrame()) return;
      rememberStored(key, save);
      if (!awaitingPersistence.current && !restored) return;
      const current = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      if (restored) {
        latestSave.current = current;
        if (away.current) note.keep(current);
      } else if (
        current.data !== latestSave.current?.data &&
        (isSaveBytes(current.data) || JSON.stringify(current) !== JSON.stringify(latestSave.current))
      ) {
        return;
      }
      awaitingPersistence.current = false;
      if (!away.current) clearAway(key);
    },
    [isActiveFrame, key, note],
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
