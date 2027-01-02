import { useCallback, useEffect, useRef } from 'react';

import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

import { clearAway, leavesAgain, readAway, rememberStored, storageKey, type AwayScope } from './away-storage';
import { useActiveFrame } from './use-active-frame';
import { useAwayEvents } from './use-away-events';
import { useAwayNote } from './use-away-note';
import { useLeavingSave } from './use-leaving-save';
import { useReturnMenu } from './use-return-menu';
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
  const returnMenu = useReturnMenu(frame, captureSaves);
  const shownRef = useRef(captureSaves);
  shownRef.current = captureSaves;
  const mayResumeRef = useRef(mayResume);
  mayResumeRef.current = mayResume;
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;
  const requestRoomPauseRef = useRef(requestRoomPause);
  requestRoomPauseRef.current = requestRoomPause;
  const isActiveFrame = useActiveFrame({ frame, key, buildId, scopeUser, scopeBranch });

  useEffect(() => {
    const restoreKey = `${key}\n${buildId}\n${scopeUser}\n${scopeBranch}`;
    if (!gameId || !frame || buildId === undefined || !solo) return;
    if (!leavesAgain.delete(key) && restoredFor.current === restoreKey) return;
    restoredFor.current = restoreKey;
    const whose = scopeUser === undefined ? undefined : { userId: scopeUser, branch: scopeBranch ?? '' };
    const snapshot = readAway(gameId, buildId, playerId, whose);
    restoredSave.current = snapshot?.inPlay === false ? undefined : snapshot?.save;
    latestSave.current = snapshot?.save;
    awaitingPersistence.current = Boolean(snapshot?.save);
    if (!snapshot || snapshot.inPlay === false) return;
    away.current = true;
    note.comesBack(snapshot);
    returnMenu.opened();
    frame.pause();
    openMenuRef.current();
  }, [buildId, frame, gameId, key, note, playerId, returnMenu, solo, scopeUser, scopeBranch]);

  useEffect(() => {
    if (wasOpen.current && !menuOpen) {
      away.current = false;
      note.wentOn();
      const ours = returnMenu.closed();
      releaseHold?.();
      // Before the game shows, nothing else lets go of the pause this menu began (#5229).
      if (ours && !shownRef.current && mayResumeRef.current?.() !== false) frame?.resume();
      restoredSave.current = undefined;
      if (frame && !awaitingPersistence.current) clearAway(key); // Without a frame no game has read it yet.
    }
    wasOpen.current = menuOpen;
  }, [frame, key, menuOpen, note, releaseHold, returnMenu]);

  useEffect(() => {
    if (!frame || buildId === undefined || !captureSaves) return;
    const observe = frame.observeSaveWrite ?? frame.onSaveWrite;
    return observe(({ saveSchemaVersion, data }) => {
      if (restoredSave.current) return;
      latestSave.current = { saveSchemaVersion, data };
      if (away.current || awaitingPersistence.current) note.keep(latestSave.current);
    });
  }, [buildId, captureSaves, frame, note]);

  const followsLate = useLeavingSave({
    frame,
    key,
    enabled: captureSaves && solo && gameId !== '',
    note,
    latestSave,
    restoredSave,
  });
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
      if (followsLate(save) && away.current) note.keep(latestSave.current);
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
    [followsLate, isActiveFrame, key, note],
  );
  /** `stored`: the save on this device that the game starts again from, where it is known. */
  const resetAway = useCallback(
    (stored?: SaveData<unknown>) => {
      away.current = false;
      note.wentOn();
      restoredSave.current = undefined;
      latestSave.current = undefined;
      awaitingPersistence.current = false;
      clearAway(key);
      if (stored) rememberStored(key, stored);
    },
    [key, note],
  );
  return { onSaveSnapshot, onSavePersisted, resetAway, alreadyReturned: returnMenu.repeats };
}
