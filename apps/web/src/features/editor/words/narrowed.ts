import { useEffect } from 'react';
import { create } from 'zustand';

import type { LineRow, Narrowed } from './lines';

/** Whose lines the open list shows. The list and the game's picture are separate places of the one open editor. */
export const useWords = create<{ isOpen: boolean; narrowed?: Narrowed }>()(() => ({ isOpen: false }));

export const narrow = (narrowed: Narrowed | undefined) => useWords.setState({ narrowed });

/** For the open list. A thing whose lines the game does not list narrows nothing. */
export function useNarrowed(rows: readonly LineRow[]): Narrowed | undefined {
  const narrowed = useWords((words) => words.narrowed);
  useEffect(() => {
    useWords.setState({ isOpen: true });
    return () => useWords.setState({ isOpen: false, narrowed: undefined });
  }, []);
  return narrowed && 'ids' in narrowed && !rows.some(({ id }) => narrowed.ids.includes(id)) ? undefined : narrowed;
}
