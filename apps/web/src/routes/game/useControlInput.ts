import { useSyncExternalStore } from 'react';

import type { FrameControls } from '../../features/editor/frame-controls';

const desktop = () => 'keyboard' as const;
const fallback = () => (globalThis.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'keyboard');
const noSubscription = () => () => {};

export function useControlInput(frame: FrameControls) {
  const input = frame.controlInput;
  const modality = useSyncExternalStore(input?.subscribe ?? noSubscription, input?.getSnapshot ?? fallback, desktop);
  return { modality, profile: input?.profile() };
}
