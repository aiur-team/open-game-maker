import { useCallback, useState } from 'react';

type Marks = Record<string, string>;

const storageKey = (gameId: string) => `ogm.looked-at.${gameId}`;

function load(gameId: string): Marks {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey(gameId)) ?? 'null');
    return typeof saved === 'object' && saved !== null ? (saved as Marks) : {};
  } catch {
    // Device storage is optional; the page keeps what was looked at in memory.
    return {};
  }
}

/**
 * What of a game was looked at on this device: a thing, and the state it was in then. In a newer state it has not been
 * looked at.
 */
export function useLookedAt(gameId: string) {
  const [marks, setMarks] = useState(() => load(gameId));
  const look = useCallback(
    (thing: string, state: string) => {
      const saved = load(gameId);
      setMarks((marks) => ({ ...marks, ...saved, [thing]: state }));
      try {
        localStorage.setItem(storageKey(gameId), JSON.stringify({ ...saved, [thing]: state }));
      } catch {
        // See load.
      }
    },
    [gameId],
  );
  return { isNew: (thing: string, state: string) => marks[thing] !== state, look };
}
