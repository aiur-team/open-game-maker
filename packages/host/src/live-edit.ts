import { gameToHostSchema, hostToGameSchema, type HostToGame } from '@ogm/contracts/bridge';
import { SceneDocSchema, type SceneDoc, type SceneOpening } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';
import type { HostBridge } from './bridge.js';
import type { EditorRing, HeldAnswer, HeldEnd, HeldMove } from '@ogm/contracts/game';
import { editorTools, type EditorTools } from './editor-tools.js';
import { createLiveEditTransport, type LiveEditBridgeOptions } from './live-edit-transport.js';
import { createLiveSceneQueue } from './live-scene-queue.js';

type DesignUpdate = Extract<HostToGame, { t: 'design.apply' }>['payload'];

export function createLiveEditBridge(options: LiveEditBridgeOptions) {
  const { requireAccess, request, unconfirmed } = createLiveEditTransport(options);
  const scenes = createLiveSceneQueue(async (doc) => {
    requireAccess();
    const message = hostToGameSchema.parse({
      v: 1,
      id: options.nextId(),
      t: 'scene.apply',
      payload: { doc },
    });
    const result = gameToHostSchema.safeParse(await request(message));
    if (!result.success || result.data.t !== 'scene.applied') return unconfirmed('live scene edit was not confirmed');
    if (!result.data.payload.ok) throw new Error('live scene edit was rejected');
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
    async applyScene(doc: SceneDoc): Promise<void> {
      requireEditing();
      return scenes.apply(SceneDocSchema.parse(doc));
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
  changeLiveMode(mode: 'play' | 'edit'): Promise<void>;
  applyScene(doc: SceneDoc): Promise<void>;
  applyLiveDesign(payload: DesignUpdate): Promise<'live' | 'restart-scene'>;
}

export function liveEditFrameControls(
  bridge: HostBridge,
  changed: () => void,
  setMode: (mode: 'play' | 'edit') => void,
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
    loadScene: (opening) => {
      changed();
      return bridge.liveEdit.loadScene(opening);
    },
    changeLiveMode: async (mode) => {
      await bridge.liveEdit.changeMode(mode);
      setMode(mode);
    },
    applyScene: (doc) => {
      changed();
      return bridge.liveEdit.applyScene(doc);
    },
    applyLiveDesign: (payload) => {
      changed();
      return bridge.liveEdit.applyDesign(payload);
    },
  };
}
