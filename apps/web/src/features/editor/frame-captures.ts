import type { GameFrame } from '@gm/host';

/** What a frame can give of the running game. A test double, or an older frame, may have none of it. */
export type FrameCaptures = Pick<GameFrame, 'captureReport' | 'captureSave' | 'captureReplay' | 'captureState'>;

export function frameCaptures(frame: Partial<FrameCaptures>): FrameCaptures {
  return {
    captureReport: () => frame.captureReport?.() ?? Promise.resolve(undefined),
    captureSave: (payload) => frame.captureSave?.(payload) ?? Promise.reject(new Error('Snapshot capture unavailable')),
    captureReplay: () => frame.captureReplay?.() ?? Promise.resolve(undefined),
    captureState: () => frame.captureState?.() ?? Promise.resolve(undefined),
  };
}
