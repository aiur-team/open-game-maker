import { useCallback, useRef, useState } from 'react';

import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';

/*
 * The owner of a New Game that stopped ("Setup failed") continues it by tapping its tile: the server resumes from the
 * first unfinished step with the title, art and answers the game already holds. The tile reads "Creating…" meanwhile,
 * and the list refetches either way, so a failure that is not cleared shows "Setup failed" again.
 */
export function useResumeCreation(gameId: string) {
  const [resuming, setResuming] = useState(false);
  const inFlight = useRef(false);
  const resume = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    setResuming(true);
    void api(`/games/${encodeURIComponent(gameId)}/resume`, { method: 'POST', reauthenticate: true })
      .catch(() => undefined)
      .finally(() => {
        inFlight.current = false;
        setResuming(false);
        void queryClient.invalidateQueries({ queryKey: ['games'] });
      });
  }, [gameId]);
  return { resuming, resume };
}
