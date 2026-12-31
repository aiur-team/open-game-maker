import { createContext, useContext, useEffect, useEffectEvent } from 'react';

const Shown = createContext<() => void>(() => undefined);
export const PlayShown = Shown.Provider;

/** Tells the card's picture over a game that the game, or the line that says why there is none, is there to see. */
export function usePlayShown(shown: boolean): void {
  const tell = useEffectEvent(useContext(Shown));
  useEffect(() => {
    if (shown) tell();
  }, [shown]);
}
