import type { GameToHost } from '@ogm/contracts/browser';
import type { GameFrame } from '@gm/host';

type ScreenThing = Extract<GameToHost, { t: 'editor.screen' }>['payload']['things'][number];
type Modality = GameFrame['overlay']['modality'];

export type FrameControlSource = {
  iframe?: HTMLIFrameElement;
  overlay?: Pick<GameFrame['overlay'], 'focusPointer'> & Partial<Pick<GameFrame['overlay'], 'modality'>>;
  inputProfile?: GameFrame['inputProfile'];
  track?: GameFrame['track'];
  on?: GameFrame['on'];
};

export type FrameControls = {
  focusGame?(): void;
  /** Hears each pause and resume the host sends the game. */
  onPaused?(callback: (paused: boolean) => void): () => void;
  /** Have the game say where these things are from now on, instead of the last ones. False in a build that cannot. */
  trackThings?(ids: readonly string[]): boolean;
  /** Where the tracked things that moved are now, as 0..1 of the picture. */
  onThings?(callback: (things: readonly ScreenThing[]) => void): () => void;
  controlInput?: Pick<Modality, 'getSnapshot' | 'subscribe'> & { profile: GameFrame['inputProfile'] };
};

export function frameControls(frame: FrameControlSource): FrameControls {
  const modality = frame.overlay?.modality;
  return {
    focusGame: () => {
      if (!frame.overlay?.focusPointer()) frame.iframe?.focus({ preventScroll: true, focusVisible: false });
    },
    trackThings: (ids) => frame.track?.(ids) ?? false,
    onThings: (callback) => frame.on?.('editor.screen', ({ things }) => callback(things)) ?? (() => {}),
    controlInput:
      modality && frame.inputProfile
        ? { getSnapshot: modality.getSnapshot, subscribe: modality.subscribe, profile: frame.inputProfile }
        : undefined,
  };
}
