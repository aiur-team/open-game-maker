import { useEffect, useRef, type RefObject } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { clearAway, leavesAgain } from './away-storage';
import type { AwayNote } from './use-away-note';

type Options = {
  frame: GameFrameController | undefined;
  buildId: string | undefined;
  gameId: string;
  key: string;
  solo: boolean;
  note: AwayNote;
  away: RefObject<boolean>;
  latestSave: RefObject<SaveData<unknown> | undefined>;
  awaitingPersistence: RefObject<boolean>;
  requestRoomPauseRef: RefObject<(() => void) | undefined>;
  openMenuRef: RefObject<() => void>;
  releaseHold?: () => void;
  mayResume?: () => boolean;
};

/** Pause synchronously on background transitions, and preserve the latest eligible solo save. */
export function useAwayEvents({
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
}: Options): void {
  const mayResumeRef = useRef(mayResume);
  mayResumeRef.current = mayResume;
  useEffect(() => {
    if (!frame || buildId === undefined) return;
    let leftMenus = false;
    const leave = () => {
      away.current = true;
      if (gameId) note.keep(latestSave.current);
      // React may not commit the menu while Safari is suspending the page.
      // Stop the frame synchronously, before asking React to show the menu.
      frame.pause();
      // On the game's own title and menus nothing goes on that needs our pause menu (core 3985). A solo game is there
      // unless it says the player is in play (#4945); a room keeps its own rules.
      leftMenus = solo && !note.waiting() && note.inPlay() !== true;
      if (leftMenus) return;
      if (!solo) requestRoomPauseRef.current?.();
      openMenuRef.current();
    };
    const comeBack = () => {
      if (!leftMenus || document.visibilityState === 'hidden') return;
      leftMenus = away.current = false;
      if (!awaitingPersistence.current) clearAway(key);
      if (mayResumeRef.current?.() !== false) frame.resume();
    };
    // Only hiding the page counts as leaving (another tab, the phone's home screen, a locked screen). A desktop window
    // losing focus never pauses: the player pauses with Menu, Escape or Back (Kevin 12-23).
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave();
      else comeBack();
    };
    if (document.visibilityState === 'hidden') leave();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', comeBack);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', comeBack);
      // Play ended inside the app (edit mode, another screen): a later visit starts fresh. A reload never gets here.
      if (away.current) {
        away.current = false;
        note.wentOn();
        releaseHold?.();
        if (!awaitingPersistence.current && !leavesAgain.has(key)) clearAway(key);
      }
    };
  }, [buildId, frame, gameId, key, note, solo]);
}
