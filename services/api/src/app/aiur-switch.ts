import { HttpError } from './errors.js';
import type { AppDeps } from './types.js';

// aiur is off until its V1 swaps in (#3427): no aiur call, and aiur-only reads answer this marker instead of a 5xx.
export const AIUR_OFF = { source: 'off' } as const;

export function aiurOff(deps: Pick<AppDeps, 'config'>): boolean {
  return deps.config.aiurEnabled === false;
}

// An aiur-only write while aiur is off.
export function refuseAiurOff(deps: Pick<AppDeps, 'config'>): void {
  if (aiurOff(deps)) throw new HttpError(409, 'aiur_off');
}
