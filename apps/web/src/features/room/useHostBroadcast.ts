import { useCallback, useEffect, useRef } from 'react';

import type { RoomRuntime } from './useRoomRuntime';

type Options = {
  room: Pick<RoomRuntime, 'session' | 'snapshot'>;
  /** How the room was opened. Only the editor's Invite opens one in `editing`. */
  initialPhase: 'editing' | 'playing' | undefined;
  mode: 'play' | 'edit';
  /** The host plays the game where he is, in the editor. */
  playing: boolean;
  /** The newest revision that the server has saved, while nothing waits to be saved. */
  savedRev: number | undefined;
  onMode(mode: 'play' | 'edit'): void;
};

/**
 * What the host's editor tells the room that his Invite opened (#3877): that a revision was saved, and when he plays.
 * The room passes a message on to everybody in it, so a revision goes without its patches. Each friend reads it from the
 * API, which refuses whoever may not. The selection is not sent.
 */
export function useHostBroadcast({ room, initialPhase, mode, playing, savedRev, onMode }: Options) {
  const { session, snapshot } = room;
  const hosts =
    mode === 'edit' && initialPhase === 'editing' && snapshot?.role === 'host' && snapshot.status === 'connected';
  const phase = snapshot?.phase;
  const branchId = snapshot?.pin?.branchId;
  const actor = snapshot?.you?.userId;
  const lastRev = snapshot?.lastRev ?? 0;
  const told = useRef(0);
  const playedIn = useRef<string>(undefined);

  useEffect(() => {
    /* A message sent on a dying line is lost, so after a reconnect the room's own number says what it still lacks. */
    if (!hosts) {
      told.current = 0;
      return;
    }
    if (savedRev === undefined || savedRev <= Math.max(told.current, lastRev) || !branchId || !actor) return;
    told.current = savedRev;
    const saved = { branchId, rev: savedRev, baseRev: savedRev - 1, actor, kind: 'manual' as const };
    session?.send({ t: 'design.tx', tx: { ...saved, patches: [] } });
  }, [actor, branchId, hosts, lastRev, savedRev, session]);

  useEffect(() => {
    if (!hosts || !session) return;
    if (phase === 'pausedForHost') {
      /* He is back. The room waits for its editor to say so, and does not end the pause by itself. */
      session.send({ t: 'phase', to: playing ? 'playing' : 'editing' });
    } else if (playing && phase === 'editing') {
      playedIn.current = session.roomId;
      session.send({ t: 'phase', to: 'playing' });
    } else if (!playing && phase === 'playing' && playedIn.current === session.roomId) {
      session.send({ t: 'phase', to: 'editing' });
    }
  }, [hosts, phase, playing, session]);

  /* The room says `playing` back to its host too, who plays in the editor and must not be taken out of it. */
  const roomId = session?.roomId;
  return useCallback(
    (next: 'play' | 'edit') => {
      if (next === 'play' && roomId !== undefined && playedIn.current === roomId) return;
      onMode(next);
    },
    [onMode, roomId],
  );
}
