import { useEffect } from 'react';

import type { GameFrameController } from '../editor/frame';
import type { RoomRuntime } from './useRoomRuntime';

type Options = {
  room: Pick<RoomRuntime, 'snapshot'>;
  frame: GameFrameController | undefined;
  /** The game has drawn its first picture. One that is stopped before that would count as stalled. */
  frameShown: boolean;
  awayHold: { current: boolean };
  setCloseLocked(locked: boolean): void;
  setMenuOpen(open: boolean): void;
};

/**
 * Whether this page waits for a match to end (#3875). Its own game stands still meanwhile, behind the app's card. The
 * pause menu, which opened when its player left the page, makes room for that card: he has no match to resume.
 */
export function useMatchWait({ awayHold, frame, frameShown, room, setCloseLocked, setMenuOpen }: Options): boolean {
  const waits = room.snapshot?.status === 'waiting';
  useEffect(() => {
    if (!waits) return;
    awayHold.current = false;
    setCloseLocked(false);
    setMenuOpen(false);
  }, [awayHold, setCloseLocked, setMenuOpen, waits]);
  useEffect(() => {
    if (!waits || !frameShown) return;
    const release = frame?.holdPause?.();
    return () => release?.(true);
  }, [frame, frameShown, waits]);
  return waits;
}
