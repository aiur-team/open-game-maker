import { awakeInterval } from '../../lib/awake';
import { probeVoice, voiceProbeFailure, type VoiceAvailability } from './voice';

/** Keeps a live-voice token ready while the tab is awake. Returns the stop. */
export function keepVoiceProbed(
  target: Parameters<typeof probeVoice>[0] | undefined,
  availability: { current: VoiceAvailability },
): () => void {
  let active = true;
  availability.current = { available: false, code: 'starting' };
  const refresh = () => {
    if (target)
      void probeVoice(target)
        .then((value) => {
          if (active) availability.current = value;
        })
        .catch((error: unknown) => {
          /* A failed refresh keeps a token that still works. */
          if (active && !availability.current.available) availability.current = voiceProbeFailure(error);
        });
  };
  refresh();
  const stop = awakeInterval(refresh, 240_000);
  return () => {
    active = false;
    stop();
  };
}
