import { gameToHostSchema, hostToGameSchema, type GameToHost, type HostToGame } from '@ogm/contracts/bridge';
import { SceneDocSchema, type SceneDoc, type SceneOpening } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';
import type { HostBridge } from './bridge.js';
import type { EditorRing, EditorView, HeldAnswer, HeldEnd, HeldMove } from '@ogm/contracts/game';
import { editorTools, type EditorTools } from './editor-tools.js';
import { createLiveEditTransport, type LiveEditBridgeOptions } from './live-edit-transport.js';
import { createLiveSceneQueue } from './live-scene-queue.js';
import type { ControllerPlacement } from './overlay-placement.js';

type SceneStanding = Extract<GameToHost, { t: 'editor.scene.standing' }>['payload'];
type DesignUpdate = Extract<HostToGame, { t: 'design.apply' }>['payload'];

export function createLiveEditBridge(options: LiveEditBridgeOptions) {
  const { requireAccess, request, unconfirmed } = createLiveEditTransport(options);
  const scenes = createLiveSceneQueue(async (doc, here) => {
    requireAccess();
    const message = hostToGameSchema.parse({
      v: 1,
      id: options.nextId(),
      t: 'scene.apply',
      payload: { doc, here },
    });
    const result = gameToHostSchema.safeParse(await request(message));
    if (!result.success || result.data.t !== 'scene.applied') return unconfirmed('live scene edit was not confirmed');
    if (!result.data.payload.ok) throw new Error(result.data.payload.error ?? 'live scene edit was rejected');
  });
  let mode: 'play' | 'edit' = 'play';
  let switching = false;
  let designVersion = 0;
  let designFailure = 0;
  const requireEditing = () => {
    requireAccess();
    if (switching || mode !== 'edit') throw new Error('The game is not ready for live edits');
  };
  return {
    async changeMode(next: 'play' | 'edit'): Promise<void> {
      requireAccess();
      if (switching) throw new Error('A mode change is already in progress');
      switching = true;
      try {
        await scenes.run(async () => {
          requireAccess();
          if (next === 'play') {
            scenes.assertConfirmed();
            if (designFailure) throw new Error('A live design update was not confirmed');
          }
          const message = hostToGameSchema.parse({ v: 1, id: options.nextId(), t: `mode:${next}`, payload: {} });
          const result = gameToHostSchema.safeParse(await request(message));
          if (!result.success || result.data.t !== 'mode.changed' || result.data.payload.mode !== next)
            return unconfirmed('live edit mode was not confirmed');
          if (!result.data.payload.ok) throw new Error(result.data.payload.error ?? 'live edit mode was rejected');
          mode = next;
        });
      } finally {
        switching = false;
      }
    },
    async applyScene(doc: SceneDoc, here?: string): Promise<void> {
      requireEditing();
      return scenes.apply(SceneDocSchema.parse(doc), here);
    },
    async applyDesign(payload: DesignUpdate): Promise<'live' | 'restart-scene'> {
      requireEditing();
      const version = ++designVersion;
      try {
        return await scenes.run(async () => {
          requireAccess();
          const message = hostToGameSchema.parse({ v: 1, id: options.nextId(), t: 'design.apply', payload });
          const result = gameToHostSchema.safeParse(await request(message));
          if (!result.success || result.data.t !== 'design.applied' || result.data.payload.rev !== payload.rev)
            return unconfirmed('live design edit was not confirmed');
          if (designFailure <= version) designFailure = 0;
          return result.data.payload.result;
        });
      } catch (error) {
        designFailure = Math.max(designFailure, version);
        throw error;
      }
    },
    async loadScene(opening: SceneOpening): Promise<string | undefined> {
      if (!switching && mode === 'play') return options.loadScene(opening);
      requireEditing();
      return scenes.run(async () => {
        scenes.assertConfirmed();
        requireAccess();
        try {
          return await options.loadScene(opening);
        } catch (error) {
          if ((error instanceof BridgeError && error.code !== 'too_large') || error instanceof TypeError)
            unconfirmed('scene load was not confirmed');
          throw error;
        }
      });
    },
  };
}

export interface LiveEditFrame extends EditorTools {
  /** Ask for `editor.screen` about these things from now on, instead of the last ones. False if the build cannot. */
  track(ids: readonly string[]): boolean;
  /** The build draws what the creator holds over it. */
  drawsHeld(): boolean;
  holdThing(thing: HeldMove): Promise<HeldAnswer> | undefined;
  releaseThing(hold: number, end: HeldEnd): void;
  /** Has the game draw these rings instead of the last ones, and says whether it did. Undefined in a build that cannot. */
  drawRings(rings: readonly EditorRing[]): Promise<boolean> | undefined;
  /** Has the game move its own camera for the editor's Hand tool. False if the build cannot. */
  setView(view: EditorView): boolean;
  changeLiveMode(mode: 'play' | 'edit'): Promise<void>;
  /** In live edit: where the player stands. Undefined in a build that cannot say. */
  sceneHere(): Promise<SceneStanding> | undefined;
  /** With `here`, in that place of the running game. Only a build that names `scene.here` takes one. */
  applyScene(doc: SceneDoc, here?: string): Promise<void>;
  applyLiveDesign(payload: DesignUpdate): Promise<'live' | 'restart-scene'>;
}

export function liveEditFrameControls(
  bridge: HostBridge,
  changed: () => void,
  setMode: (mode: 'play' | 'edit') => void,
  placement?: Pick<ControllerPlacement, 'forGame'>,
): LiveEditFrame & Pick<HostBridge, 'loadScene'> {
  const tools = editorTools(bridge, changed);
  return {
    ...tools,
    track: (ids) => tools.supports('track') && bridge.send('editor.track', { ids: [...ids] }),
    drawsHeld: () => tools.supports('hold'),
    holdThing: (thing) => bridge.hold(thing),
    releaseThing: (hold, end) => {
      if (tools.supports('hold')) bridge.send('editor.hold', { hold, end });
    },
    drawRings: (rings) =>
      tools.supports('rings')
        ? bridge.ask('editor.rings', { rings }, 'editor.ringsDrawn', 1_000).then(({ drawn }) => drawn)
        : undefined,
    setView: ({ pan: [x, y], zoom }) => tools.supports('camera') && bridge.send('editor.camera', { pan: [x, y], zoom }),
    loadScene: (opening) => {
      changed();
      return bridge.liveEdit.loadScene(opening);
    },
    changeLiveMode: async (mode) => {
      await bridge.liveEdit.changeMode(mode);
      setMode(mode);
    },
    sceneHere: () =>
      tools.supports('scene.here') ? bridge.ask('editor.scene.here', {}, 'editor.scene.standing') : undefined,
    applyScene: async (doc, here) => {
      /* Any other build would take it for the next scene of its pool. */
      if (here !== undefined && !tools.supports('scene.here')) throw new Error('This build has no place to change');
      changed();
      return bridge.liveEdit.applyScene(doc, here);
    },
    applyLiveDesign: (payload) => {
      changed();
      return bridge.liveEdit.applyDesign(placement?.forGame('design.apply', payload) ?? payload);
    },
  };
}
