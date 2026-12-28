import type { Context } from 'hono';

import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { clientIp, createRateLimiter } from '../auth/rate-limit.js';

const WRONG_CODES_AN_HOUR = 10;

/**
 * Refuses a wrong code, and after ten wrong ones in an hour every code from that address or account: a code is short
 * enough to guess, so guessing has to be slow. A right code counts nowhere (#3914).
 */
export function createGuessLimit() {
  const address = createRateLimiter(WRONG_CODES_AN_HOUR);
  const account = createRateLimiter(WRONG_CODES_AN_HOUR);
  return function find<T>(c: Context<ApiBindings>, userId: string, look: () => T | undefined, wrong: HttpError): T {
    const tries = [
      { limit: address, key: clientIp(c.req.raw.headers) },
      { limit: account, key: userId },
    ];
    const spent = tries.filter(({ limit, key }) => limit.spent(key));
    if (spent.length > 0) {
      // The page names the time from which a code works again (#3958).
      const resetAt = Math.max(...spent.map(({ limit, key }) => limit.resetAt(key) ?? 0));
      const details = resetAt > 0 ? { resetsAt: new Date(resetAt).toISOString() } : undefined;
      throw new HttpError(429, 'rate_limited', undefined, details);
    }
    const found = look();
    if (found !== undefined) return found;
    for (const { limit, key } of tries) limit(key);
    throw wrong;
  };
}
