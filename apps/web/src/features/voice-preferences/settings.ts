export type VoicePreferences = { talkLive?: false };

/** `talkLive: false` is an earlier choice that still stops voice from starting by itself. */
export function loadVoicePreferences(storage?: Storage): VoicePreferences {
  try {
    const value: unknown = JSON.parse((storage ?? window.localStorage).getItem('ogm.voice-preferences') ?? '{}');
    if (typeof value === 'object' && value !== null && (value as Record<string, unknown>).talkLive === false)
      return { talkLive: false };
  } catch {
    // Unreadable storage means no earlier choice.
  }
  return {};
}
