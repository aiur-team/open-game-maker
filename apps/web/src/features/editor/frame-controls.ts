import type { ControllerLayout, GameToHost, SceneDoc } from '@ogm/contracts/browser';
import type { EditorView } from '@ogm/contracts/game';
import type { GameFrame } from '@gm/host';

type SceneStanding = Extract<GameToHost, { t: 'editor.scene.standing' }>['payload'];
type ScreenThing = Extract<GameToHost, { t: 'editor.screen' }>['payload']['things'][number];
type Modality = GameFrame['overlay']['modality'];

export type FrameControlSource = {
  iframe?: HTMLIFrameElement;
  overlay?: Pick<GameFrame['overlay'], 'focusPointer'> &
    Partial<Pick<GameFrame['overlay'], 'modality' | 'placement' | 'setLayout'>>;
  inputProfile?: GameFrame['inputProfile'];
  track?: GameFrame['track'];
  drawsHeld?: GameFrame['drawsHeld'];
  holdThing?: GameFrame['holdThing'];
  releaseThing?: GameFrame['releaseThing'];
  drawRings?: GameFrame['drawRings'];
  setView?: GameFrame['setView'];
  sceneHere?: GameFrame['sceneHere'];
  applyScene?: GameFrame['applyScene'];
  supports?: GameFrame['supports'];
  setTest?: GameFrame['setTest'];
  setTime?: GameFrame['setTime'];
  mark?: GameFrame['mark'];
  startAt?: GameFrame['startAt'];
  lines?: GameFrame['lines'];
  showLine?: GameFrame['showLine'];
  checkScene?: GameFrame['checkScene'];
  rollPool?: GameFrame['rollPool'];
  sceneTrail?: GameFrame['sceneTrail'];
  picture?: GameFrame['picture'];
  on?: GameFrame['on'];
};

export type FrameControls = {
  focusGame?(): void;
  /** Gives the game the keyboard with a key that the page got, and then the release of that key. */
  passKey?(event: KeyboardEvent): void;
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
  /** Has the running build move its own camera. One on its way to Edit gets the view once it is there. */
  setView?(view: EditorView): void;
  /** The game may have its own view again: it starts, or its arena was put back. */
  onViewLost?(callback: () => void): () => void;
  /** The place the player stands in, as a scene. Undefined in a build that cannot say. */
  sceneHere?(): Promise<SceneStanding | undefined>;
  /** Shows the scene in that place of the running game. A newer one takes the place of one that still waits. */
  applyHere?(doc: SceneDoc, key: string): Promise<void>;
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
  /** Every text a player can read, or those with these ids. */
  lines?: GameFrame['lines'];
  /** Shows one of them where a player reads it. Only in edit mode. */
  showLine?: GameFrame['showLine'];
  /** What the game finds in a scene as it is drawn now. */
  checkScene?: GameFrame['checkScene'];
  /** One draw from the scenes the game picks from by chance. */
  rollPool?: GameFrame['rollPool'];
  /** The way through the scene that was tried last. */
  sceneTrail?: GameFrame['sceneTrail'];
  /** The game as it is drawn now, also while it stands still. */
  picture?: GameFrame['picture'];
  /** The layout of the on-screen controls that the maker of the running game gives every player. */
  makerLayout?(): ControllerLayout | undefined;
  controlInput?: Pick<Modality, 'getSnapshot' | 'subscribe'> & { profile: GameFrame['inputProfile'] };
};

/** `switched` waits for a game on its way to Edit or Play. */
export function frameControls(frame: FrameControlSource, switched = () => Promise.resolve()): FrameControls {
  const modality = frame.overlay?.modality;
  const focusGame = () => {
    if (!frame.overlay?.focusPointer()) frame.iframe?.focus({ preventScroll: true, focusVisible: false });
  };
  /* Where the last key went: its release goes there too, whatever has the focus by then. */
  let keyTarget: Element | undefined;
  return {
    focusGame,
    passKey: (event) => {
      const down = event.type === 'keydown';
      if (down) {
        focusGame();
        const { activeElement: active, body } = document;
        keyTarget = active && active !== body && active !== frame.iframe ? active : undefined;
      }
      const { code, key, keyCode, location, shiftKey } = event;
      // The pointer of a game that has one lies on this page. Everything else listens in its frame (frame-observer.ts).
      if (keyTarget) keyTarget.dispatchEvent(new KeyboardEvent(event.type, event));
      else
        frame.iframe?.contentWindow?.postMessage(
          { type: 'ogm.frame.key.v1', down, key: { code, key, keyCode, location, shiftKey } },
          '*',
        );
    },
    trackThings: (ids) => frame.track?.(ids) ?? false,
    onThings: (callback) => frame.on?.('editor.screen', ({ things }) => callback(things)) ?? (() => {}),
    drawsHeld: () => frame.drawsHeld?.() ?? false,
    holdThing: (thing) => frame.holdThing?.(thing),
    releaseThing: (hold, end) => frame.releaseThing?.(hold, end),
    drawRings: (rings) => frame.drawRings?.(rings),
    setView: (view) =>
      void switched()
        .then(() => frame.setView?.(view))
        .catch(() => {
          /* A game that never got to Edit has its own view. */
        }),
    onViewLost: (callback) => {
      const stops = [frame.on?.('ready', callback), frame.on?.('editor.arenaApplied', callback)];
      return () => stops.forEach((stop) => stop?.());
    },
    sceneHere: async () => {
      await switched();
      return frame.sceneHere?.();
    },
    applyHere: async (doc, key) => {
      await switched();
      await frame.applyScene?.(doc, key);
    },
    supports: frame.supports,
    setTest: frame.setTest,
    setTime: frame.setTime,
    mark: frame.mark,
    startAt: frame.startAt,
    lines: frame.lines,
    showLine: frame.showLine,
    checkScene: frame.checkScene,
    rollPool: frame.rollPool,
    sceneTrail: frame.sceneTrail,
    picture: frame.picture,
    makerLayout: () => frame.overlay?.placement?.makerLayout,
    controlInput:
      modality && frame.inputProfile
        ? { getSnapshot: modality.getSnapshot, subscribe: modality.subscribe, profile: frame.inputProfile }
        : undefined,
  };
}
