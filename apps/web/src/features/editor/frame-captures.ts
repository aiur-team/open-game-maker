import type { GameFrame } from '@gm/host';

/** What a frame can give of the running game. A test double, or an older frame, may have none of it. */
export type FrameCaptures = Pick<GameFrame, 'captureReport' | 'captureSave' | 'captureReplay' | 'captureState'> & {
  /** Show one declared control set and return the one it replaced, for measuring where each set puts its buttons. */
  showControls(set: string): string | undefined;
};

export function frameCaptures(
  frame: Partial<FrameCaptures> & { overlay?: Partial<Pick<GameFrame['overlay'], 'setLayout'>> },
): FrameCaptures {
  return {
    captureReport: () => frame.captureReport?.() ?? Promise.resolve(undefined),
    captureSave: (payload) => frame.captureSave?.(payload) ?? Promise.reject(new Error('Snapshot capture unavailable')),
    captureReplay: () => frame.captureReplay?.() ?? Promise.resolve(undefined),
    captureState: () => frame.captureState?.() ?? Promise.resolve(undefined),
    showControls: (set) => frame.overlay?.setLayout?.(set),
  };
}
