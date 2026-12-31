import { useCallback, useEffect, useRef } from 'react';

import { type roomLobby, showsMatchLobby } from './RoomLayer';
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
  lobby,
  playsOn = false,
}: {
  menuOpen: boolean;
  mode: 'play' | 'edit';
  roomId?: string;
  room: Pick<RoomRuntime, 'session' | 'snapshot'>;
  lobby?: ReturnType<typeof roomLobby>;
  /** The game's matches go on without this player, so nothing asks the room to pause. */
  playsOn?: boolean;
}): { request(away?: boolean): void; back(): void } {
  /* No match runs in the lobby yet, and a pause would cover every player's lobby until someone lifts it (#3370). */
  const inLobby = showsMatchLobby(room.snapshot, lobby !== undefined);
  const pauseRequested = useRef(false);
  const awayRequested = useRef(false);
  const awayIntent = useRef(false);
  const liftBy = useRef(0);
  const requestPause = useCallback(
    (away = false) => {
      if (playsOn) return;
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
    [inLobby, playsOn, roomId, room.session, room.snapshot?.status, room.snapshot?.phase],
  );
  /** He looks at the page again. Only his absence ends, and he may leave once more. */
  const back = useCallback(() => {
    room.session?.send({ t: 'match.pause.request', away: false });
    awayRequested.current = false;
    awayIntent.current = false;
  }, [room.session]);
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
  return { request: requestPause, back };
}
