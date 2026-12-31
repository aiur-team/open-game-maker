import type { AppDeps } from '../app/types.js';

// When a voice call last failed for a reason the person cannot fix (the provider refused, the host is down), per app.
// ponytail: kept in memory, so a restart forgets it; product questions still surface by age (commands/list.ts).
const refusedAt = new WeakMap<object, number>();
const REFUSAL_HOLDS_MS = 6 * 3_600_000;
// The person's own side: a blocked microphone or a second tap is no reason to think voice is down.
const PERSON_SIDE = new Set(['mic_denied', 'starting', 'point_in_voice']);

export function noteVoiceFailure(deps: Pick<AppDeps, 'db'>, code: string, now = Date.now()): void {
  if (!PERSON_SIDE.has(code)) refusedAt.set(deps.db, now);
}

export function voiceRefusedRecently(deps: Pick<AppDeps, 'db'>, now = Date.now()): boolean {
  const at = refusedAt.get(deps.db);
  return at !== undefined && now - at < REFUSAL_HOLDS_MS;
}
