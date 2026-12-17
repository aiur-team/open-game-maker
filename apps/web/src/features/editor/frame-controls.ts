import type { GameFrame } from '@gm/host';

type Modality = GameFrame['overlay']['modality'];

export type FrameControlSource = {
  iframe?: HTMLIFrameElement;
  overlay?: Pick<GameFrame['overlay'], 'focusPointer'> & Partial<Pick<GameFrame['overlay'], 'modality'>>;
  inputProfile?: GameFrame['inputProfile'];
};

export type FrameControls = {
  focusGame?(): void;
  controlInput?: Pick<Modality, 'getSnapshot' | 'subscribe'> & { profile: GameFrame['inputProfile'] };
};

export function frameControls(frame: FrameControlSource): FrameControls {
  const modality = frame.overlay?.modality;
  return {
    focusGame: () => {
      if (!frame.overlay?.focusPointer()) frame.iframe?.focus();
    },
    controlInput:
      modality && frame.inputProfile
        ? { getSnapshot: modality.getSnapshot, subscribe: modality.subscribe, profile: frame.inputProfile }
        : undefined,
  };
}
