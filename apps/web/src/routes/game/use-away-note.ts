import { useEffect, useMemo, useRef } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { scopedAway, writeAway, type AwaySnapshot } from './away-storage';

type Source = {
  frame: GameFrameController | undefined;
  key: string;
  buildId: string | undefined;
  solo: boolean;
  scopeUser?: string;
  scopeBranch?: string;
};

export type AwayNote = {
  /** What the game says of itself now. A room has its own rules for a player who leaves, so there it says nothing. */
  inPlay(): boolean | undefined;
  /** Notes that the player left a solo game, with the save and what the game says. */
  keep(save?: SaveData<unknown>): void;
  /**
   * This start brought back a player who had left in play. Until they go on, the game just loaded knows nothing of
   * that, so what the note says stays, also when the browser closes the tab once more (#5337).
   */
  comesBack(left: AwaySnapshot): void;
  /** Whether such a player has not gone on yet. */
  waiting(): boolean;
  wentOn(): void;
};

export function useAwayNote({ frame, key, buildId, solo, scopeUser, scopeBranch }: Source): AwayNote {
  /** Once the player has seen this page, leaving it counts anew. */
  const seen = useRef(document.visibilityState !== 'hidden');
  useEffect(() => {
    const look = () => void (seen.current ||= document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  return useMemo(() => {
    let back: { at?: number } | undefined;
    const inPlay = () => (solo ? frame?.state().inPlay : undefined);
    return {
      inPlay,
      keep: (save) => {
        if (!solo || buildId === undefined) return;
        const playing = back ? true : inPlay();
        const note = scopedAway(buildId, save, scopeUser, scopeBranch, playing);
        // Out of play, a run read from an older note stays as old as it is (#5229).
        writeAway(key, playing ? { ...note, at: seen.current ? undefined : back?.at } : note);
      },
      comesBack: ({ at }) => void (back = { at }),
      waiting: () => back !== undefined,
      wentOn: () => void (back = undefined),
    };
  }, [frame, key, buildId, solo, scopeUser, scopeBranch]);
}
