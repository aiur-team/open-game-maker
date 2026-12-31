import type { GameCommand } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { voiceRefusedRecently } from '../voice/refusals.js';

// Product questions are asked in a voice session only when voice is configured; without it they are listed one by one
// like any decision, so they always have a way to be answered.
export function voiceConfigured(deps: AppDeps): boolean {
  return Boolean(deps.config.voiceTokenSecret && deps.config.voiceWsUrl);
}

// How long a product question waits for a voice talk before it shows as a card anyway (#4919).
const VOICE_WAIT_MS = { blocking: 30 * 60_000, other: 4 * 3_600_000 };

// A product question (#612) waits in its game's queue for a voice talk only while one can happen: voice is set up, the
// last call did not fail on the provider's side, and it has not waited too long.
export function waitsForVoice(deps: AppDeps, command: GameCommand, now = Date.now()): boolean {
  if (command.text_only !== true || !voiceConfigured(deps) || voiceRefusedRecently(deps, now)) return false;
  return now - Date.parse(command.opened_at) < VOICE_WAIT_MS[command.blocking ? 'blocking' : 'other'];
}
