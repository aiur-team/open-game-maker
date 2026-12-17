import { useCallback, useEffect, useRef } from 'react';

import type { RoomRuntime } from './useRoomRuntime';

/** How long the editor menu's room pause may still land after the menu closed and be lifted. */
export const PAUSE_LIFT_WINDOW_MS = 5_000;

/**
 * Opening the game menu in a room asks the match to pause. The play panel's Resume lifts the pause itself; the
 * editor's menu (#1326) only closes, so the pause it asked for is lifted here or the other players stay paused.
 */
export function useMenuRoomPause({
  menuOpen,
  mode,
  roomId,
  room,
  inLobby = false,
}: {
  menuOpen: boolean;
  mode: 'play' | 'edit';
  roomId?: string;
  room: Pick<RoomRuntime, 'session' | 'snapshot'>;
  /** The match lobby is up: no match runs yet, and a pause would cover every player's lobby until it is lifted. */
  inLobby?: boolean;
}): (away?: boolean) => void {
  const pauseRequested = useRef(false);
  const awayRequested = useRef(false);
  const awayIntent = useRef(false);
  const liftBy = useRef(0);
  const requestPause = useCallback(
    (away = false) => {
      if (away) awayIntent.current = true;
      if (room.snapshot?.status !== 'connected' || inLobby) {
        pauseRequested.current = false;
        awayRequested.current = false;
        return;
      }
      if (
        (!pauseRequested.current || (awayIntent.current && !awayRequested.current)) &&
        roomId !== undefined &&
        room.session
      ) {
        // Older room servers reject unknown fields, so first request an ordinary pause they understand.
        if (!pauseRequested.current) room.session.send({ t: 'match.pause.request' });
        if (awayIntent.current && !awayRequested.current) room.session.send({ t: 'match.pause.request', away: true });
        pauseRequested.current = true;
        if (awayIntent.current) awayRequested.current = true;
      }
    },
    [inLobby, roomId, room.session, room.snapshot?.status, room.snapshot?.phase],
  );
  useEffect(() => {
    if (!menuOpen) {
      if (pauseRequested.current && mode === 'edit') {
        /*
         * Closed before the pause landed: keep the request pending a few seconds and lift the pause when it arrives.
         * Past that, a pause is someone else's and stays.
         */
        liftBy.current ||= Date.now() + PAUSE_LIFT_WINDOW_MS;
        if (!room.snapshot?.matchPause && Date.now() < liftBy.current) return;
        if (room.snapshot?.matchPause && Date.now() < liftBy.current) {
          room.session?.send({ t: 'match.resume.request' });
        }
      }
      pauseRequested.current = false;
      awayRequested.current = false;
      awayIntent.current = false;
      liftBy.current = 0;
      return;
    }
    // Reopened after a request that never landed: ask again.
    if (liftBy.current !== 0 && Date.now() >= liftBy.current) pauseRequested.current = false;
    liftBy.current = 0;
    requestPause(awayIntent.current);
  }, [menuOpen, mode, room.session, room.snapshot?.matchPause, requestPause]);
  return requestPause;
}
