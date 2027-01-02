import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { pushToast } from '../../lib/notify/slice';

/** Nothing when everything is saved: then Play starts at once. */
type Save = (gameId: string, client: QueryClient) => Promise<void> | undefined;
let save: Save | undefined;
/** The room's save (`scenes/scene-here.ts`) says itself what it is, so Play loads nothing of the editor. */
export const setSaveBeforePlay = (next: Save) => void (save = next);

/** The longest Play waits for the place's save. */
const PLAY_WAIT_MS = 15_000;
/** The games whose Play waits now: a second press, also of another Play button, changes nothing. */
const waiting = new Set<string>();

/** Play waits for the place to be saved, so the game loads every piece (issue 5230). A failed save says "Not saved". */
export function usePlayAfterSave(gameId: string, play: () => void): () => void {
  const client = useQueryClient();
  /* What Play does by the time the save is there: nothing once the game was left. */
  const now = useRef<{ gameId: string; play: () => void }>(undefined);
  useEffect(() => {
    now.current = { gameId, play };
    return () => void (now.current = undefined);
  }, [gameId, play]);
  return useCallback(() => {
    if (waiting.has(gameId)) return;
    const saving = save?.(gameId, client);
    if (!saving) return play();
    waiting.add(gameId);
    /* A save without an answer does not hold Play for ever; it goes on, and the browser keeps the steps. */
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>(
      (resolve) => (timer = setTimeout(() => resolve(pushToast('Not saved')), PLAY_WAIT_MS)),
    );
    void Promise.race([saving, late])
      .finally(() => {
        clearTimeout(timer);
        waiting.delete(gameId);
      })
      .then(() => now.current?.gameId === gameId && now.current.play());
  }, [client, gameId, play]);
}
