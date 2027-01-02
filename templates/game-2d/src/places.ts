import { readScenePool, sceneFinder } from '@gm/sdk/core';
import type { GameInstance, HostApi, SceneDoc } from '@ogm/contracts';

import type { PlatformDesign, PlatformSave, TemplateContext } from './game.js';
import { addPlayer, GROUND_Y, platformsFromDesign, restoreSimulation, startsOf } from './state.js';

/*
 * The levels the creator makes on the map, beside the game's own one of design/level.json. What is drawn there is read
 * by the ids of the items of the category `map` in manifest.ts.
 */

/** How wide and high a cell of the map is in the level: as high as a player. */
const CELL = 40;
const rowsOf = ({ bounds }: SceneDoc) => bounds?.height ?? 16;

/** A drawn level as the design the whole game reads. The lowest cells stand on the ground. */
export function designOf(doc: SceneDoc, { globals, ...design }: PlatformDesign): PlatformDesign {
  const entities: PlatformDesign['entities'] = {};
  for (const [id, { pose, props }] of Object.entries(doc.objects)) {
    const prefab = props?.item;
    if (prefab !== 'platform' && prefab !== 'start') continue;
    const at = { x: (pose.x + 0.5) * CELL, y: GROUND_Y - (rowsOf(doc) - pose.y) * CELL };
    const size = prefab === 'platform' ? { w: CELL, h: CELL } : {};
    entities[id] = { id, prefab, level: doc.scene, origin: 'creator', props: { ...at, ...size } };
  }
  const width = Math.max(640, (doc.bounds?.width ?? 16) * CELL);
  return { ...design, globals: { ...globals, 'level.width': width }, entities };
}

/** The levels this game knows, and the one it is played in now. Without a drawn one that is its own. */
export function createPlaces(context: TemplateContext) {
  let own = context.design;
  let place: SceneDoc | undefined;
  /** It was drawn from the pool, and not opened by the creator. */
  let isDrawn = false;
  const known = new Map<string | undefined, SceneDoc | undefined>([[undefined, undefined]]);
  let find: (scene: string) => void = () => undefined;

  const keepPlace = () => {
    if (place) context.state.place = place.scene;
    else delete context.state.place;
  };
  const show = (next: SceneDoc | undefined, drawn = false) => {
    isDrawn = drawn;
    if (next === place) return;
    place = next;
    context.design = place ? designOf(place, own) : own;
    context.state.platforms = platformsFromDesign(context.design);
    keepPlace();
    context.lifecycle?.restartScene({ width: context.design.globals['level.width'] });
  };
  const toStarts = () => {
    for (const { playerIndex, id } of [...context.state.players.values()])
      addPlayer(context.state, context.design, playerIndex, id);
  };
  const open = (next: SceneDoc | undefined) => {
    show(next);
    toStarts();
  };

  const restore = (saved: PlatformSave) => {
    const isKnown = known.has(saved.place);
    if (isKnown) show(known.get(saved.place), isDrawn && saved.place !== undefined);
    context.state = restoreSimulation(context.design, saved);
    return isKnown;
  };

  return {
    /** How far the level goes up. */
    top: () => (place ? Math.min(0, GROUND_Y - rowsOf(place) * CELL) : 0),
    /** The creator changed the game's own level or its settings. */
    setDesign(next: PlatformDesign) {
      const starts = JSON.stringify(startsOf(context.design));
      own = next;
      context.design = place ? designOf(place, own) : own;
      context.state.platforms = platformsFromDesign(context.design);
      if (JSON.stringify(startsOf(context.design)) !== starts) toStarts();
    },
    /** In the editor the game's own level is shown until the creator opens another: that one the editor changes. */
    settle() {
      if (isDrawn && context.editing?.()) open(undefined);
    },
    open(next: SceneDoc) {
      known.set(next.scene, next);
      open(next);
    },
    /** Goes on where a saved run was. When that level is gone, the players start again in this one. */
    goOn(saved: PlatformSave) {
      if (restore(saved)) return;
      keepPlace();
      toStarts();
    },
    /** As the host of the room says. Everybody stays where it has them, also while its level can't be had here. */
    follow(snapshot: PlatformSave) {
      if (!restore(snapshot)) find(snapshot.place!);
    },
    /** Reads every level the creator put into the game, and goes to one of them. */
    async read(host: HostApi) {
      find = sceneFinder(host, ({ doc }) => known.set(doc.scene, doc));
      const pool = await readScenePool(host);
      for (const { doc } of pool) known.set(doc.scene, doc);
      const first = pool[pool.length > 1 ? host.rng.int(pool.length) : 0];
      if (!first) return;
      show(first.doc, true);
      toStarts();
    },
  };
}
export type Places = ReturnType<typeof createPlaces>;

/** What the editor asks a game about a level of the map: show it, try it. */
export const placeHooks = (
  places: Places,
): Pick<GameInstance<PlatformDesign, PlatformSave>, 'loadScene' | 'tryScene'> => ({
  loadScene: ({ doc }) => void places.open(doc),
  tryScene: ({ doc }) => void places.open(doc),
});
