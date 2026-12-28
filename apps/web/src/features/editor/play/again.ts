import { useEffect, useState } from 'react';

import { pushToast } from '../../../lib/notify/slice';
import { useEditorShell } from '../shell/context';

/**
 * Back to where this play began, with the settings as they are now (issue 4453): the arena's fight starts over, and
 * elsewhere a build that `rewinds` goes back to the exact moment. Nothing where neither can be done.
 */
export function useAgain(alone: boolean, onGone: () => void): (() => void) | undefined {
  const { frame, arena } = useEditorShell().editor;
  /* The game could not be marked when this play began, such as in the middle of a cutscene. */
  const [refusedBy, setRefusedBy] = useState<typeof frame>();
  const canMark = alone && frame?.supports?.('mark') === true;
  /* A game that starts over while its creator plays, such as at another moment, was never in edit mode. */
  useEffect(() => {
    if (canMark) frame.mark?.()?.catch(() => undefined);
  }, [frame, canMark]);
  if (!alone || !frame) return undefined;
  if (arena?.playing) return arena.again;
  if (!canMark || refusedBy === frame) return undefined;
  return () => {
    const refuse = () => {
      setRefusedBy(frame);
      pushToast('This play cannot start again');
    };
    void frame.startAt?.('mark')?.then(({ ok }) => (ok ? onGone() : refuse()), refuse);
  };
}
