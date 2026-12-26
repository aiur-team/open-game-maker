import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';

const CHECK_MS = 1_000;
const BETWEEN_MS = 10_000;

/**
 * The app throws messages away when too many arrive at once, and one of them may have been a save the game now takes as
 * written. After such a loss, once it is quiet again, ask for the game's current save with the request that leaving
 * through the menu uses. A game too old to answer goes on as before.
 */
export function askForLostSaves(frame: GameFrameController, receive: (save: SaveData<unknown>) => void) {
  let lost = frame.state?.().dropped ?? 0;
  let owed = false;
  let asking = false;
  let askedAt = -Infinity;
  /* Only a game that has saved in this frame is asked: before that it may not have restored the player's progress. */
  let saved = false;
  let stopped = false;
  const timer = setInterval(() => {
    const state = frame.state?.();
    if (!state || !frame.captureSave) return;
    if (state.dropped > lost) {
      lost = state.dropped;
      owed = true;
      return;
    }
    const { manifest, bridgeState, startupSaveError } = state;
    if (!owed || !saved || asking || bridgeState !== 'ready' || startupSaveError) return;
    if (!manifest?.saves || manifest.importedSave || Date.now() - askedAt < BETWEEN_MS) return;
    owed = false;
    asking = true;
    askedAt = Date.now();
    frame
      .captureSave()
      .then((save) => {
        if (!stopped) receive(save);
      })
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
  }, CHECK_MS);
  return {
    sawSave: () => {
      saved = true;
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
