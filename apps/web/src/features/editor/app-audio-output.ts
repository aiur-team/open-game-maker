import type { GameFrameOptions } from '@gm/host';

import { ctx, output, resumeFromGame } from '../../lib/sound/context';

/** The app plays the game's sound, and restarts it from a tap that only the game saw. */
export function appAudioOutput(
  container: HTMLElement,
  entry: AudioNode | null | undefined,
  onStart: (() => void) | undefined,
): NonNullable<GameFrameOptions['audioOutput']> {
  return {
    context: ctx,
    // Past the app's volume (a game has its own) but through the fade on hide and show.
    destination: entry ?? output,
    onGesture: () => resumeFromGame(container),
    ...(onStart ? { onStart } : {}),
  };
}
