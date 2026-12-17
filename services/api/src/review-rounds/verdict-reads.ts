import { AiurHttpError, AiurUnavailableError, type AiurClient, type Decision } from '@ogm/aiur-client';

const VERDICT_FAILURE_BACKOFF_MS = 30_000;

function unavailable(error: unknown): boolean {
  return (
    error instanceof AiurUnavailableError ||
    (error instanceof AiurHttpError && (error.status === 429 || error.status >= 500)) ||
    (error instanceof Error && error.message === 'review_daemon_unavailable')
  );
}

/**
 * Verdict reads for the reconcile loop. Each pass reads a game's ticket once however many rounds it has, and an
 * unavailable daemon is left alone for 30 seconds instead of being asked again for every round on every pass.
 */
export function createVerdictReads(clientForGame: (gameId: string) => Promise<AiurClient>, now: () => number) {
  const failures = new Map<string, number>();
  return () => {
    for (const [key, failedAt] of failures) {
      const elapsed = now() - failedAt;
      if (elapsed < 0 || elapsed >= VERDICT_FAILURE_BACKOFF_MS) failures.delete(key);
    }
    const fetched = new Map<string, Decision[]>();
    return async (gameId: string): Promise<Pick<AiurClient, 'decisions'>> => ({
      async decisions(query, signal) {
        const key = JSON.stringify([gameId, query?.ticket]);
        if (failures.has(key)) return [];
        const shared = fetched.get(key);
        if (shared) return shared;
        try {
          const decisions = await (await clientForGame(gameId)).decisions(query, signal);
          fetched.set(key, decisions);
          return decisions;
        } catch (error) {
          if (unavailable(error)) failures.set(key, now());
          throw error;
        }
      },
    });
  };
}
