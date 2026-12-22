import { useEffect, useState } from 'react';

import { LIMITS_V2 } from '@ogm/contracts/browser';

import { entryMessage } from './RoomEntry';
import type { RoomSessionSnapshot } from './session';

/** The players a running match stands still for. */
function missingSeats({ epoch, matchLobby }: RoomSessionSnapshot) {
  if (!epoch) return [];
  return (matchLobby?.seats ?? []).filter((seat) => seat.userId !== '' && !seat.connected && !seat.forfeited);
}

/** Whom the match waits for, and for how long at most. A page that came in later doesn't know how long. */
function waitingFor(room: RoomSessionSnapshot, now: number): string | undefined {
  const missing = missingSeats(room);
  if (missing.length === 0) return undefined;
  const names = new Intl.ListFormat('en-GB').format(missing.map((seat) => seat.name));
  const lostAt = Math.max(...missing.map(({ seat }) => room.lostAt?.[seat] ?? 0));
  const seconds = Math.ceil((lostAt - now) / 1_000) + LIMITS_V2.seatReconnectSec;
  return `Waiting for ${names}${seconds > 0 ? `, ${seconds} second${seconds === 1 ? '' : 's'}` : ''}`;
}

/** The line above Resume. The pause menu opens when a player leaves the page, and covers what the room says there. */
export function roomNote(room: RoomSessionSnapshot | undefined, gameTitle: string, now: number): string | undefined {
  if (room === undefined) return undefined;
  const pausedBy = room.matchPause && `Paused by ${room.matchPause.name}`;
  return entryMessage(room.status, room.rejection, gameTitle) ?? waitingFor(room, now) ?? pausedBy;
}

/** What the open pause menu says about the room, and the seconds until the match goes on. Both count down. */
export function useRoomNote(room: RoomSessionSnapshot | undefined, gameTitle: string) {
  const resumeAt = room?.matchPause?.resumeAt;
  const counts = Boolean(resumeAt) || (room !== undefined && missingSeats(room).length > 0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!counts) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [counts]);
  const left = resumeAt ? resumeAt - (now + (room?.serverOffsetMs ?? 0)) : 0;
  return {
    note: roomNote(room, gameTitle, now),
    countdown: resumeAt ? Math.max(1, Math.ceil(left / 1_000)) : undefined,
  };
}
