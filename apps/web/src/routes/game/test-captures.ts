import type { ReplayRecord } from '@gm/host';

import type { GameFrameController } from '../../features/editor/frame';

/** What the test hook can ask of the running game. */
export function testCaptures(frame: { current: GameFrameController | undefined }) {
  return {
    captureReplay: () => frame.current?.captureReplay?.() ?? Promise.resolve(undefined),
    captureState: () => frame.current?.captureState?.() ?? Promise.resolve(undefined),
    captureSave: () => frame.current?.captureSave?.() ?? Promise.resolve(undefined),
    showControls: (set: string) => frame.current?.showControls?.(set),
    verifyReplay: (replay: ReplayRecord) =>
      frame.current?.verifyReplay?.(replay) ?? Promise.reject(new Error('game frame does not support replay')),
  };
}
