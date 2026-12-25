import { useEffect, useState } from 'react';

import { GlassCheckbox } from '../../components/glass';
import type { RoomSessionSnapshot } from './session';

import './away-vote.css';

/**
 * Who is missing from the match, and one box for everybody who is there. The boxes open after a wait, each player ticks
 * only his own, and once all are ticked the room goes on without the missing ones.
 */
export function AwayVote({
  room,
  onVote,
}: {
  room: Pick<RoomSessionSnapshot, 'matchAway' | 'serverOffsetMs' | 'you'>;
  onVote(yes: boolean): void;
}) {
  const { away = [], voters = [], opensAt = 0 } = room.matchAway ?? {};
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [opensAt]);
  const seconds = Math.max(0, Math.ceil((opensAt - (now + (room.serverOffsetMs ?? 0))) / 1_000));
  const question = `Go on without ${away.map(({ name }) => name).join(' and ')}?`;
  return (
    <div className="away-vote" role="group" aria-label={question}>
      <p className="mf-note">{question}</p>
      {seconds > 0 ? <p className="mf-note away-vote-seconds">{seconds}</p> : null}
      {voters.map(({ userId, name, yes }) => (
        <GlassCheckbox
          key={userId}
          label={name}
          checked={yes}
          disabled={seconds > 0 || userId !== room.you?.userId}
          onChange={(event) => onVote(event.target.checked)}
        />
      ))}
    </div>
  );
}
