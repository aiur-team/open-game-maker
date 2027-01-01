import type { GameToHost } from '@ogm/contracts/browser';
import type { GameFrame } from '@gm/host';

type ScreenThing = Extract<GameToHost, { t: 'editor.screen' }>['payload']['things'][number];
type Modality = GameFrame['overlay']['modality'];

export type FrameControlSource = {
  iframe?: HTMLIFrameElement;
  overlay?: Pick<GameFrame['overlay'], 'focusPointer'> & Partial<Pick<GameFrame['overlay'], 'modality' | 'setLayout'>>;
  inputProfile?: GameFrame['inputProfile'];
  track?: GameFrame['track'];
  drawsHeld?: GameFrame['drawsHeld'];
  holdThing?: GameFrame['holdThing'];
  releaseThing?: GameFrame['releaseThing'];
  drawRings?: GameFrame['drawRings'];
  supports?: GameFrame['supports'];
  setTest?: GameFrame['setTest'];
  setTime?: GameFrame['setTime'];
  mark?: GameFrame['mark'];
  startAt?: GameFrame['startAt'];
  checkScene?: GameFrame['checkScene'];
  rollPool?: GameFrame['rollPool'];
  sceneTrail?: GameFrame['sceneTrail'];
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
  /** The running build draws what the creator holds over it. */
  drawsHeld?(): boolean;
  holdThing?: GameFrame['holdThing'];
  releaseThing?: GameFrame['releaseThing'];
  drawRings?: GameFrame['drawRings'];
  /** What this build's editor can do, by the names of the editor contract. */
  supports?: GameFrame['supports'];
  /** Every test value of the game. Starting a fight sends them too, with `play`. */
  setTest?: GameFrame['setTest'];
  /** How fast the test runs. `step` runs single steps while it stands still. */
  setTime?: GameFrame['setTime'];
  /** Remember this moment for `startAt`. The game does so itself when play follows on editing. */
  mark?: GameFrame['mark'];
  /** Back to where play began. Nothing is saved from then on. */
  startAt?: GameFrame['startAt'];
  /** What the game finds in a scene as it is drawn now. */
  checkScene?: GameFrame['checkScene'];
  /** One draw from the scenes the game picks from by chance. */
  rollPool?: GameFrame['rollPool'];
  /** The way through the scene that was tried last. */
  sceneTrail?: GameFrame['sceneTrail'];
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
    drawsHeld: () => frame.drawsHeld?.() ?? false,
    holdThing: (thing) => frame.holdThing?.(thing),
    releaseThing: (hold, end) => frame.releaseThing?.(hold, end),
    drawRings: (rings) => frame.drawRings?.(rings),
    supports: frame.supports,
    setTest: frame.setTest,
    setTime: frame.setTime,
    mark: frame.mark,
    startAt: frame.startAt,
    checkScene: frame.checkScene,
    rollPool: frame.rollPool,
    sceneTrail: frame.sceneTrail,
    controlInput:
      modality && frame.inputProfile
        ? { getSnapshot: modality.getSnapshot, subscribe: modality.subscribe, profile: frame.inputProfile }
        : undefined,
  };
}
