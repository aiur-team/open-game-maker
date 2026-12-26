import { useEffect, useState } from 'react';

import type { GameFrameController } from '../editor/frame';
import type { RoomSessionSnapshot } from './session';

/**
 * A guest without edit access never opens the editor (#3925): while the host edits they stay on the game page behind the
 * room's card, and their own game holds still in edit mode. Only the next match phase lets it run again, so a build load
 * or a lost host between two edits does not start it behind the card.
 */
export function useGuestWait(
  snapshot: RoomSessionSnapshot | undefined,
  canEdit: boolean,
  frame: Pick<GameFrameController, 'setMode'> | undefined,
): boolean {
  const [hostEdits, setHostEdits] = useState(false);
  const phase = snapshot?.phase;
  if (phase === 'editing' && !hostEdits) setHostEdits(true);
  if ((phase === 'playing' || phase === undefined) && hostEdits) setHostEdits(false);
  const waits = snapshot?.role === 'peer' && !canEdit;
  const held = waits && hostEdits;
  useEffect(() => {
    if (!held) return;
    frame?.setMode('edit');
    return () => frame?.setMode('play');
  }, [frame, held]);
  return waits;
}
