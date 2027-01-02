import { formatWaitingLabel, WAIT_LABEL_AFTER_MS, WAIT_RING_AFTER_MS } from '@ogm/contracts/browser';
import { useEffect, useState } from 'react';

import { GlassWorkingLine } from '../../components/glass';
import type { RoomSessionSnapshot } from './session';

import './match-waiting.css';

/** In a running match this page hears nothing from the room: its own line is lost, and no other player is to blame. */
export function losesRoom(snapshot: RoomSessionSnapshot): boolean {
  return snapshot.status === 'connected' && snapshot.quiet === true && snapshot.matchLobby?.running === true;
}

type Stage = 'none' | 'ring' | 'label';

/**
 * Whom the match waits for (#3881): nothing for a short wait, a ring after 0.3 s, the name after 1 s. A small pill at
 * the top edge that touches pass through, so the boards stay seen and playable. The room's own pause says more.
 */
export function MatchWaiting({ snapshot }: { snapshot?: RoomSessionSnapshot }) {
  const seats = snapshot?.matchWaiting;
  const waits =
    seats !== undefined &&
    snapshot?.status === 'connected' &&
    snapshot.matchLobby?.running === true &&
    snapshot.matchPause === undefined &&
    !losesRoom(snapshot);
  const [stage, setStage] = useState<Stage>('none');
  useEffect(() => {
    setStage('none');
    if (!waits) return;
    // Counted from when the wait began: a second late player joining it does not start it again.
    const ring = setTimeout(() => setStage('ring'), WAIT_RING_AFTER_MS);
    const label = setTimeout(() => setStage('label'), WAIT_LABEL_AFTER_MS);
    return () => {
      clearTimeout(ring);
      clearTimeout(label);
    };
  }, [waits]);
  if (!waits || stage === 'none') return null;
  return (
    <div className="match-waiting" role="status" aria-live="polite">
      <GlassWorkingLine aria-hidden="true" />
      {stage === 'label' ? <span>{formatWaitingLabel(seats, snapshot.matchLobby?.seats)}</span> : null}
    </div>
  );
}
