/** `talkLive: false` is an earlier choice that still stops voice from starting by itself. */
export type VoicePreferences = { readReplies: boolean; talkLive?: false };
const key = 'ogm.voice-preferences';
export const changedEvent = 'ogm:voice-preferences';
let fallback: VoicePreferences = { readReplies: false };
let memoryOnly = false;

export function loadVoicePreferences(storage?: Storage): VoicePreferences {
  if (memoryOnly && !storage) return fallback;
  try {
    const value: unknown = JSON.parse((storage ?? window.localStorage).getItem(key) ?? '{}');
    if (typeof value === 'object' && value !== null) {
      const record = value as Record<string, unknown>;
      return {
        readReplies: record.readReplies === true,
        ...(record.talkLive === false && { talkLive: false as const }),
      };
    }
  } catch {
    return fallback;
  }
  return { readReplies: false };
}

export function saveVoicePreferences(value: VoicePreferences, storage?: Storage): VoicePreferences {
  fallback = value;
  try {
    (storage ?? window.localStorage).setItem(key, JSON.stringify(value));
    if (!storage) memoryOnly = false;
  } catch {
    if (!storage) memoryOnly = true;
    // Keep the current in-memory choice.
  }
  window.dispatchEvent(new CustomEvent(changedEvent, { detail: value }));
  return value;
}
