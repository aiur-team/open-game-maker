import { useEffect, type RefObject } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { clearAway, FOCUS_POLL_MS, scopedAway, writeAway } from './away-storage';

type Options = {
  frame: GameFrameController | undefined;
  buildId: string | undefined;
  gameId: string;
  key: string;
  solo: boolean;
  scopeUser?: string;
  scopeBranch?: string;
  away: RefObject<boolean>;
  latestSave: RefObject<SaveData<unknown> | undefined>;
  awaitingPersistence: RefObject<boolean>;
  requestRoomPauseRef: RefObject<(() => void) | undefined>;
  openMenuRef: RefObject<() => void>;
  releaseHold?: () => void;
};

/** Pause synchronously on background transitions, and preserve the latest eligible solo save. */
export function useAwayEvents({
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
}: Options): void {
  useEffect(() => {
    if (!frame || buildId === undefined) return;
    const keep = () => {
      if (gameId && solo) writeAway(key, scopedAway(buildId, latestSave.current, scopeUser, scopeBranch));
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
  }, [buildId, frame, gameId, key, solo, scopeUser, scopeBranch]);
}
