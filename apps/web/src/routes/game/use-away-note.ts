import { useMemo } from 'react';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { scopedAway, writeAway } from './away-storage';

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
};

export function useAwayNote({ frame, key, buildId, solo, scopeUser, scopeBranch }: Source): AwayNote {
  return useMemo(() => {
    const inPlay = () => (solo ? frame?.state().inPlay : undefined);
    return {
      inPlay,
      keep: (save) => {
        if (solo && buildId !== undefined) writeAway(key, scopedAway(buildId, save, scopeUser, scopeBranch, inPlay()));
      },
    };
  }, [frame, key, buildId, solo, scopeUser, scopeBranch]);
}
