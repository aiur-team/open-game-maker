import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { markSuccessor, sameSave } from './away-storage';
import type { AwayNote } from './use-away-note';

type Options = {
  frame: GameFrameController | undefined;
  key: string;
  enabled: boolean;
  note: AwayNote;
  latestSave: RefObject<SaveData<unknown> | undefined>;
  restoredSave: RefObject<SaveData<unknown> | undefined>;
};

/**
 * A reload hides the page only as it is taken down, so the save the game then sends finds no page to arrive in (#5231).
 * `beforeunload` comes earlier, while the browser still waits for the next page: ask the game for its save there, and
 * the note written on leaving holds the run as it is. Nothing is written here, as the player may still stay.
 * A game that takes longer to answer than the next page to arrive comes back from its last autosave.
 *
 * The answer is for each save that reached this device. True when it was the last one the game sent before the save
 * taken here, and only arrived after it: then the run goes on from that one.
 */
export function useLeavingSave({ frame, key, enabled, note, latestSave, restoredSave }: Options) {
  const taken = useRef<{ save: SaveData<unknown>; sentBefore?: SaveData<unknown> }>(undefined);
  useEffect(() => {
    if (!frame || !enabled) return;
    let active = true;
    const ask = () => {
      const { manifest, startupSaveError } = frame.state();
      // Only in play: a game on its menus, or one that does not say, may hold an empty run.
      // After a failed start the next load asks for the stored save again. An imported save does not fit in the note.
      if (!frame.captureSave || !note.inPlay() || startupSaveError || manifest?.importedSave) return;
      void frame.captureSave().then(
        ({ saveSchemaVersion, data }) => {
          // Until the player resumes, a restored save is the game's state (see `useAwayPause`).
          if (!active || restoredSave.current) return;
          const save = { saveSchemaVersion, data };
          // Asked twice, because the player stayed the first time: the save before is still the game's own.
          const again = taken.current !== undefined && taken.current.save === latestSave.current;
          taken.current = { save, sentBefore: again ? taken.current?.sentBefore : latestSave.current };
          latestSave.current = save;
          markSuccessor(key, save);
        },
        () => undefined,
      );
    };
    window.addEventListener('beforeunload', ask);
    return () => {
      active = false;
      window.removeEventListener('beforeunload', ask);
    };
  }, [enabled, frame, key, latestSave, note, restoredSave]);
  return useCallback(
    (stored: SaveData<unknown>): boolean => {
      const { save, sentBefore } = taken.current ?? {};
      if (!save || !sentBefore || save !== latestSave.current || !sameSave(sentBefore, stored)) return false;
      markSuccessor(key, save);
      return true;
    },
    [key, latestSave],
  );
}
