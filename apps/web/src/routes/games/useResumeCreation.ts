import { useCallback, useRef, useState } from 'react';

import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import type { GameSummary } from './types';

/*
 * The owner of a New Game that stopped ("Setup failed") continues it by tapping its tile: the server resumes from the
 * first unfinished step with the title, art and answers the game already holds. The tile reads "Creating…" meanwhile,
 * and the list refetches either way, so a failure that is not cleared shows "Setup failed" again.
 */
export function useResumeCreation(userId: string | undefined) {
  const [running, setRunning] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(new Set<string>());
  const canResume = useCallback(
    (game: GameSummary) => Boolean(userId) && game.ownerId === userId && game.creationStatus === 'failed',
    [userId],
  );
  const resume = useCallback((gameId: string) => {
    if (inFlight.current.has(gameId)) return;
    inFlight.current.add(gameId);
    setRunning((current) => new Set(current).add(gameId));
    void api(`/games/${encodeURIComponent(gameId)}/resume`, { method: 'POST', reauthenticate: true })
      .catch(() => undefined)
      .finally(() => {
        inFlight.current.delete(gameId);
        setRunning((current) => {
          const next = new Set(current);
          next.delete(gameId);
          return next;
        });
        void queryClient.invalidateQueries({ queryKey: ['games'] });
      });
  }, []);
  const shown = useCallback(
    (game: GameSummary): GameSummary => (running.has(game.id) ? { ...game, creationStatus: 'creating' } : game),
    [running],
  );
  return { canResume, resume, shown };
}
