import {
  arenaDeclares,
  type PoolRoll,
  type SceneDoc,
  type SceneFields,
  type SceneFindings,
  type SceneTrail,
} from '@ogm/contracts/browser';
import type { EditorLine, PlacementResult } from '@ogm/contracts/game';

import type { HostBridge, ReadyPayload } from './bridge.js';

/**
 * What the editor can do with a build, by the names of `ready.editor`. Builds from before that list say it with flags
 * and capabilities; for them this is worked out here and nowhere else, until the last one is republished.
 */
export function supportsOf(ready: ReadyPayload): ReadonlySet<string> {
  if (ready.editor) return new Set(ready.editor);
  const { capabilities } = ready.manifest;
  const old: Record<string, unknown> = {
    live: capabilities.includes('live-edit'),
    project: capabilities.includes('editor.project'),
    track: ready.screenTracking,
    hold: ready.heldDrawing,
    scene: ready.sceneLoading,
    'scene.try': ready.sceneTry,
    /* These were never announced: such a build answers a tap with nothing and refuses the others with a message. */
    pick: true,
    /* Also a category that only tests cards, without a canvas. */
    arena: arenaDeclares(ready.manifest) !== undefined,
    action: true,
  };
  return new Set(Object.keys(old).filter((name) => old[name]));
}

type Rate = 0 | 0.25 | 0.5 | 1;

/** What the editor asks of a running test. A build that doesn't name the tool is not asked: false, or no promise. */
export interface EditorTools {
  supports(name: string): boolean;
  /** Every value of the manifest's `editor.test`. */
  setTest(values: Record<string, unknown>): boolean;
  /** `step` runs that many steps and needs rate 0. */
  setTime(rate: Rate, step?: number): boolean;
  mark(): Promise<PlacementResult> | undefined;
  startAt(at: 'mark' | { x: number; y: number }): Promise<PlacementResult> | undefined;
  lines(ids?: readonly string[]): Promise<EditorLine[]> | undefined;
  /** Shows a line in the game that stands still for its editor. */
  showLine(id: string): Promise<PlacementResult> | undefined;
  /** What the game finds in a drawing; undefined where it could not look. */
  checkScene(doc: SceneDoc, fields: SceneFields): Promise<SceneFindings | undefined> | undefined;
  /** One draw from the game's pool of scenes; undefined where it could not make one. */
  rollPool(seed: number): Promise<PoolRoll | undefined> | undefined;
  /** The way through the scene that was tried last. */
  sceneTrail(): Promise<SceneTrail | undefined> | undefined;
  /** The game as it is drawn now, as a small WebP data URL; undefined where it has none. Rejects after 700 ms. */
  picture(): Promise<string | undefined> | undefined;
}

/** A message waits for its picture, so this is short. */
const PICTURE_MS = 700;

/** `changed` hears of what makes a replay of this run impossible. */
export function editorTools(bridge: HostBridge, changed: () => void): EditorTools {
  let names: ReadonlySet<string> = new Set();
  bridge.on('ready', (ready) => {
    names = supportsOf(ready);
  });
  const supports = (name: string) => names.has(name);
  return {
    supports,
    setTest(values) {
      if (!supports('test')) return false;
      changed();
      return bridge.send('editor.test', { values });
    },
    setTime(rate, step) {
      if (!supports('time')) return false;
      changed();
      return bridge.send('editor.time', step === undefined ? { rate } : { rate, step });
    },
    mark: () => (supports('mark') ? bridge.ask('editor.mark', {}, 'editor.marked') : undefined),
    startAt(at) {
      if (!supports(at === 'mark' ? 'mark' : 'from')) return undefined;
      changed();
      return bridge.ask('editor.start', { at }, 'editor.started');
    },
    lines: (ids) =>
      supports('lines')
        ? bridge.ask('editor.lines', ids ? { ids: [...ids] } : {}, 'editor.linesFound').then(({ lines }) => lines)
        : undefined,
    showLine: (id) => (supports('line.show') ? bridge.ask('editor.line.show', { id }, 'editor.line.shown') : undefined),
    checkScene: (doc, fields) =>
      supports('scene.check')
        ? bridge
            .ask('editor.scene.check', { doc, fields }, 'editor.scene.checked', 3_000)
            .then((answer) => (answer.ok ? (answer as SceneFindings) : undefined))
        : undefined,
    sceneTrail: () =>
      supports('trail')
        ? bridge.ask('editor.trail', {}, 'editor.trailed', 3_000).then(({ trail }) => trail)
        : undefined,
    picture: () =>
      supports('picture')
        ? bridge.ask('editor.picture', {}, 'editor.pictured', PICTURE_MS).then(({ image }) => image)
        : undefined,
    rollPool: (seed) =>
      supports('pool')
        ? bridge.ask('editor.pool', { seed }, 'editor.pooled', 3_000).then(({ roll }) => roll as PoolRoll | undefined)
        : undefined,
  };
}
