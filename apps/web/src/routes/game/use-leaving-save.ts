import { useEffect, type RefObject } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import type { AwayNote } from './use-away-note';

type Options = {
  frame: GameFrameController | undefined;
  enabled: boolean;
  note: AwayNote;
  latestSave: RefObject<SaveData<unknown> | undefined>;
  restoredSave: RefObject<SaveData<unknown> | undefined>;
};

/**
 * A reload hides the page only as it is taken down, so the save the game then sends finds no page to arrive in (#5231).
 * `beforeunload` comes earlier, while the browser still waits for the next page: ask the game for its save there, and
 * the note written on leaving holds the run as it is. Nothing is written here, as the player may still stay.
 */
export function useLeavingSave({ frame, enabled, note, latestSave, restoredSave }: Options): void {
  useEffect(() => {
    if (!frame || !enabled) return;
    let active = true;
    const ask = () => {
      const { manifest, startupSaveError } = frame.state();
      // On its menus a game may hold an empty run, so one that does not say where it is must have saved here before.
      const hasRun = note.inPlay() ?? latestSave.current !== undefined;
      // After a failed start the next load asks for the stored save again. An imported save does not fit in the note.
      if (!frame.captureSave || !hasRun || startupSaveError || manifest?.importedSave) return;
      void frame.captureSave().then(
        ({ saveSchemaVersion, data }) => {
          // Until the player resumes, a restored save is the game's state (see `useAwayPause`).
          if (active && !restoredSave.current) latestSave.current = { saveSchemaVersion, data };
        },
        () => undefined,
      );
    };
    window.addEventListener('beforeunload', ask);
    return () => {
      active = false;
      window.removeEventListener('beforeunload', ask);
    };
  }, [enabled, frame, latestSave, note, restoredSave]);
}
