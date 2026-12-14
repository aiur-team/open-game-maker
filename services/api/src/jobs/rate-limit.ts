import type { AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';

const limiters = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();

// Bound attempts per signed-in user independently of the spend and concurrency limits.
export function allowJobCreate(deps: AppDeps, userId: string): boolean {
  let limiter = limiters.get(deps);
  if (!limiter) {
    limiter = createRateLimiter(10);
    limiters.set(deps, limiter);
  }
  return limiter(userId);
}
