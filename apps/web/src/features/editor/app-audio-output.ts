import type { GameFrameOptions } from '@gm/host';

import { ctx, resumeFromGame } from '../../lib/sound/context';

/** The app plays the game's sound, and restarts it from a tap that only the game saw. */
export function appAudioOutput(
  container: HTMLElement,
  entry: AudioNode | null | undefined,
  onStart: (() => void) | undefined,
): NonNullable<GameFrameOptions['audioOutput']> {
  return {
    context: ctx,
    destination: entry ?? ctx.destination,
    onGesture: () => resumeFromGame(container),
    ...(onStart ? { onStart } : {}),
  };
}
