import { useEffect, type RefObject } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { clearAway, scopedAway, writeAway } from './away-storage';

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
    // Only hiding the page counts as leaving (another tab, the phone's home screen, a locked screen). A desktop window
    // losing focus never pauses: the player pauses with Menu, Escape or Back (Kevin 12-23).
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave();
    };
    if (document.visibilityState === 'hidden') leave();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', leave);
      // Play ended inside the app (edit mode, another screen): a later visit starts fresh. A reload never gets here.
      if (away.current) {
        away.current = false;
        releaseHold?.();
        if (!awaitingPersistence.current) clearAway(key);
      }
    };
  }, [buildId, frame, gameId, key, solo, scopeUser, scopeBranch]);
}
