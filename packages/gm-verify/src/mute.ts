/**
 * Check browsers run on the host and must stay silent (#2149). Chromium mutes its output and keeps the audio pipeline
 * running. WebKit has no mute switch, so it gets no sound server: its AudioContext still runs and advances, as the
 * audio mirror check shows, but nothing reaches a speaker.
 */
export const MUTE_AUDIO_ARGS: readonly string[] = ['--mute-audio'];
export const MUTED_AUDIO_ENV: Readonly<Record<string, string>> = {
  PULSE_SERVER: 'unix:/nonexistent',
  PIPEWIRE_REMOTE: 'none',
};
