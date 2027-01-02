import { scatterOpen } from '@gm/sdk/proc';
import { SCENE_MODEL_PACK_ADAPTER, sceneItemAsset, type SceneDoc, type SceneObject } from '@ogm/contracts/browser';

import { cellKey, type Cell } from './edit';
import { canDraw, type MapPack, type Sprites } from './pack';

/** How much is strewn, from 0 to 100, and which arrangement of it. */
export type Strewn = { amount: number; seed: number };
type Item = { id: string; asset?: string };
type Around = {
  pack: MapPack;
  sprites: Sprites;
  /** What is strewn. */
  items: readonly Item[];
  /** What it stands on. */
  on: readonly Item[];
  /** Cells where the place is entered or left. */
  openings?: readonly Cell[];
  /** Items the game walks over: they are floor to keep in reach, and nothing is strewn on them. */
  walk?: readonly string[];
};

const isStrewn = ({ props }: SceneObject) => props?.scattered !== undefined;

/** What was strewn over a scene last, as its pieces say. */
export const strewnOf = (doc: SceneDoc): Strewn | undefined =>
  Object.values(doc.objects).find(isStrewn)?.props?.scattered as Strewn | undefined;

/** What a piece of this item looks like: its asset, or its block. */
const artOf = ({ id, asset }: Item) => asset ?? sceneItemAsset(id);

const ground = (doc: SceneDoc, on: readonly Item[]) => {
  const items = new Set(on.map(({ id }) => id));
  const assets = new Set(on.map(artOf));
  return Object.values(doc.objects).filter(({ asset, props }) =>
    typeof props?.item === 'string' ? items.has(props.item) : assets.has(asset),
  );
};
const drawable = ({ pack, sprites, items }: Around) => items.filter((item) => canDraw(pack, sprites, artOf(item)));

/** Whether anything can be strewn here: on a scene of models that has the ground for it. */
export const canStrew = (doc: SceneDoc, around: Around): boolean =>
  around.pack.adapter.id === SCENE_MODEL_PACK_ADAPTER &&
  drawable(around).length > 0 &&
  ground(doc, around.on).length > 0;

/** The scene with this much strewn over it, in place of what was. All the other pieces stay as they are. */
export function strew(doc: SceneDoc, around: Around, { amount, seed }: Strewn): SceneDoc {
  const kept = Object.entries(doc.objects).filter(([, object]) => !isStrewn(object));
  const objects = Object.fromEntries(kept);
  const floor = new Set(ground(doc, around.on));
  const layer = around.pack.layerFor('');
  const walk = new Set(around.walk);
  const isWalked = ({ props }: SceneObject) => typeof props?.item === 'string' && walk.has(props.item);
  const walked = new Set(kept.flatMap(([, object]) => (isWalked(object) ? [cellKey(object.pose)] : [])));
  const placed = scatterOpen(
    {
      cells: [...floor].map(({ pose: { x, y } }) => ({ x, y })),
      blocked: kept.flatMap(([, object]) =>
        floor.has(object) || isWalked(object) ? [] : [{ x: object.pose.x, y: object.pose.y }],
      ),
      openings: around.openings,
    },
    drawable(around),
    amount,
    seed,
  );
  /* Leaving a piece out only frees a cell, so all stays in reach. */
  for (const { cell, item } of placed.filter(({ cell }) => !walked.has(cellKey(cell)))) {
    /* The same pieces have the same names every time. One that was moved away keeps its own. */
    let id = `strewn-${cellKey(cell).replace(',', '_')}`;
    while (objects[id]) id += '_';
    const props = { item: item.id, scattered: { amount, seed } };
    objects[id] = { asset: artOf(item), layer, pose: { ...cell }, rotation: 0, props };
  }
  return {
    ...doc,
    layers: doc.layers[layer] ? doc.layers : { ...doc.layers, [layer]: { kind: 'objects', order: 0 } },
    objects,
  };
}
