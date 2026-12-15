import { useEffect } from 'react';

import { awakeInterval, holdAwake, isAwake } from '../../lib/awake';
import { probeVoice, voiceProbeFailure, type VoiceAvailability } from './voice';

/* A token lasts 300 s. A tab that slept past that asks for a new one at the tap instead of using a dead one. */
const TOKEN_STALE_MS = 290_000;

/** A hands-free call has no input to watch, and its replies still have to arrive: stay awake while it runs. */
export function useHoldAwake(calling: boolean): void {
  useEffect(() => (calling ? holdAwake() : undefined), [calling]);
}

/** Keeps a live-voice token ready while the tab is awake. Returns the stop. */
export function keepVoiceProbed(
  target: Parameters<typeof probeVoice>[0] | undefined,
  availability: { current: VoiceAvailability },
): () => void {
  let active = true;
  let stale: ReturnType<typeof setTimeout> | undefined;
  availability.current = { available: false, code: 'starting' };
  const refresh = () => {
    if (target)
      void probeVoice(target)
        .then((value) => {
          if (!active) return;
          availability.current = value;
          clearTimeout(stale);
          stale = setTimeout(() => {
            availability.current = { available: false, code: 'starting' };
            /* Stale while awake means the last refresh failed: try again now. A sleeping tab refreshes on wake. */
            if (isAwake()) refresh();
          }, TOKEN_STALE_MS);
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
    clearTimeout(stale);
    stop();
  };
}
