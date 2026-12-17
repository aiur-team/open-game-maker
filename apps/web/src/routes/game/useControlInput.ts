import { useCallback, useSyncExternalStore } from 'react';

import type { FrameControls } from '../../features/editor/frame-controls';

type Modality = 'touch' | 'gamepad' | 'keyboard';
const desktop = () => 'keyboard|' as const;
const fallback = () => (globalThis.matchMedia?.('(pointer: coarse)').matches ? 'touch|' : 'keyboard|');
const noSubscription = () => () => {};
/* The host swaps the pad profile from its poller without an event, so the page rechecks while it is open. */
const PROFILE_RECHECK_MS = 1_000;

export function useControlInput(frame: FrameControls) {
  const input = frame.controlInput;
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!input) return () => {};
      const stop = input.subscribe(changed);
      const timer = setInterval(changed, PROFILE_RECHECK_MS);
      return () => {
        stop();
        clearInterval(timer);
      };
    },
    [input],
  );
  const snapshot = useCallback(() => (input ? `${input.getSnapshot()}|${input.profile().id}` : fallback()), [input]);
  const [modality] = useSyncExternalStore(input ? subscribe : noSubscription, snapshot, desktop).split('|') as [
    Modality,
  ];
  return { modality, profile: input?.profile() };
}
