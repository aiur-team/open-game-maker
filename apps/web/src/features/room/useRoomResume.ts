import type { RefObject } from 'react';

import { useAwayReturn } from './useAwayReturn';
import { useMenuRoomPause } from './useMenuRoomPause';
import type { RoomRuntime } from './useRoomRuntime';

type Options = {
  pause: Pick<Parameters<typeof useMenuRoomPause>[0], 'menuOpen' | 'mode' | 'lobby' | 'playsOn'>;
  roomId: string | undefined;
  room: Pick<RoomRuntime, 'session' | 'snapshot'>;
  /** This page was left, and its game waits until its player is back. */
  awayHold: RefObject<boolean>;
  menuOpenRef: RefObject<boolean>;
  busy: RefObject<boolean>;
  setCloseLocked(locked: boolean): void;
  setMenuOpen(open: boolean): void;
};

/** The menu's pause, and the ways back into a standing match: Resume, a look at the page, and a vote to go on. */
export function useRoomResume(options: Options) {
  const { pause, roomId, room, awayHold, menuOpenRef, busy, setCloseLocked, setMenuOpen } = options;
  const { session, snapshot } = room;
  const { request: requestRoomPause, back: sayBack } = useMenuRoomPause({ ...pause, roomId, room });
  /* A disconnected room cannot resume a held match; a menu opened over a running one still closes. */
  const roomHeld =
    roomId !== undefined &&
    snapshot?.status !== 'connected' &&
    (snapshot?.matchPause !== undefined || awayHold.current);
  const { leaving } = useAwayReturn({
    room,
    playsOn: pause.playsOn,
    isMenuOpen: () => menuOpenRef.current,
    isGone: () => awayHold.current,
    onBack: (menuStays) => {
      sayBack();
      awayHold.current = false;
      setCloseLocked(false);
      if (!menuStays) setMenuOpen(false);
    },
  });
  return {
    roomHeld,
    leaving,
    requestRoomPause,
    resumePlay: () => {
      if (roomHeld || busy.current) return;
      setCloseLocked(false);
      if (roomId !== undefined && (snapshot?.matchPause || awayHold.current))
        session?.send({ t: 'match.resume.request' });
      setMenuOpen(false);
    },
    vote: (yes: boolean) => {
      const epoch = snapshot?.matchAway?.epoch;
      if (epoch !== undefined) session?.send({ t: 'match.away.vote', epoch, yes });
    },
  };
}
