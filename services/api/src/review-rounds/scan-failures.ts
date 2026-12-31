const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 15 * 60_000;
/* Only fixed codes are written out: a message can hold a game's name, a repository or a path. */
const CODE = /^(?:E[A-Z0-9_]+|[a-z]+(?:_[a-z0-9]+)+)$/u;

type Failure = { name?: unknown; code?: unknown; status?: unknown; message?: unknown; cause?: unknown };

/** Why a scan failed, in words that are safe in a log. */
export function failureReason(error: unknown): string {
  const failure = (error ?? {}) as Failure;
  const cause = (failure.cause ?? {}) as Failure;
  const code = [failure.code, cause.code, failure.message].find(
    (value): value is string => typeof value === 'string' && CODE.test(value),
  );
  const status = typeof failure.status === 'number' ? String(failure.status) : undefined;
  return [status, code].filter(Boolean).join(' ') || 'unknown';
}

/**
 * A single failure is tried again on the next poll. A game that keeps failing then waits one minute, and twice as long
 * each time after that, up to 15 minutes.
 */
export function scanBackoff() {
  const failed = new Map<string, { times: number; retryAt: number }>();
  return {
    waiting: (gameId: string, now: Date) => now.getTime() < (failed.get(gameId)?.retryAt ?? 0),
    failed(gameId: string, now: Date) {
      const times = (failed.get(gameId)?.times ?? 0) + 1;
      const wait = times === 1 ? 0 : Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (times - 2));
      failed.set(gameId, { times, retryAt: now.getTime() + wait });
    },
    succeeded: (gameId: string) => void failed.delete(gameId),
  };
}
