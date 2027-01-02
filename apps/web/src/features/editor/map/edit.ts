import {
  SCENE_MODEL_PACK_ADAPTER,
  thingOf,
  type SceneDoc,
  type SceneObject,
  type ScenePackAdapter,
  type SceneTile,
} from '@ogm/contracts/browser';

import type { MapPack } from './pack';

/**
 * The map maker's edits on a scene document (#1209). Game-agnostic: each returns a new document (or the same one when
 * nothing changed), and pack rules (facings, joins) come from the scene's pack adapter.
 */

export type Cell = { x: number; y: number };
/** A painted cell on one tile layer. */
export type TileRef = { layer: string; cell: string; objectId?: string };

export const cellKey = ({ x, y }: Cell): string => `${x},${y}`;
export const parseCell = (cell: string): Cell => {
  const [x, y] = cell.split(',').map(Number) as [number, number];
  return { x, y };
};

export function tileAt(doc: SceneDoc, ref: TileRef): SceneTile | SceneObject | undefined {
  return ref.objectId ? doc.objects[ref.objectId] : doc.layers[ref.layer]?.tiles?.[ref.cell];
}

/** A piece's scene unit. */
export const unitOf = ({ layer, cell, objectId }: TileRef): string =>
  objectId ? `object:${objectId}` : `tile:${layer}:${cell}`;

/** The piece of a scene unit, where it is now. Nothing once it is gone. */
export function pieceOf(doc: SceneDoc, unit: string | undefined): TileRef | undefined {
  const [kind, id = '', cell = ''] = unit?.split(':') ?? [];
  if (kind === 'tile') return doc.layers[id]?.tiles?.[cell] && { layer: id, cell };
  const object = kind === 'object' ? doc.objects[id] : undefined;
  return object && { layer: object.layer, cell: cellKey(object.pose), objectId: id };
}

/** A piece the creator has had in hand is theirs, and no slider strews it anew (strew.ts). */
function owned<Piece extends SceneTile | SceneObject>(piece: Piece): Piece {
  if (piece.props?.scattered === undefined) return piece;
  const props = { ...piece.props };
  delete props.scattered;
  return { ...piece, props };
}

/** The document with this piece changed, where it is there. */
export function withPiece(
  doc: SceneDoc,
  ref: TileRef,
  change: <Piece extends SceneTile | SceneObject>(piece: Piece) => Piece,
): SceneDoc {
  const object = ref.objectId === undefined ? undefined : doc.objects[ref.objectId];
  if (object) return { ...doc, objects: { ...doc.objects, [ref.objectId!]: owned(change(object)) } };
  const tile = doc.layers[ref.layer]?.tiles?.[ref.cell];
  return tile && ref.objectId === undefined
    ? withTiles(doc, ref.layer, (tiles) => {
        tiles[ref.cell] = change(tile);
      })
    : doc;
}

function nextObjectId(doc: SceneDoc): string {
  let id: string;
  do {
    id = `object-${crypto.randomUUID()}`;
  } while (doc.objects[id]);
  return id;
}

/** A pack's rules, and the cells that something outside the scene stands on. */
export type SceneRules = ScenePackAdapter & { isTaken?(cell: Cell): boolean };

function isOpen(doc: SceneDoc, rules: SceneRules, cell: Cell): boolean {
  if (rules.isTaken?.(cell)) return false;
  const bounds = doc.bounds;
  return !bounds || (cell.x >= 0 && cell.y >= 0 && cell.x < bounds.width && cell.y < bounds.height);
}

function withTiles(doc: SceneDoc, layer: string, edit: (tiles: Record<string, SceneTile>) => void): SceneDoc {
  const current = doc.layers[layer];
  if (current?.kind !== 'tiles') return doc;
  const tiles = { ...current.tiles };
  edit(tiles);
  return { ...doc, layers: { ...doc.layers, [layer]: { ...current, tiles } } };
}

/** Let the pack re-pick joined pieces (fences, walls, shores) around the cells that changed. */
function joined(doc: SceneDoc, adapter: ScenePackAdapter, layer: string, cells: readonly string[]): SceneDoc {
  if (!adapter.autotile || cells.length === 0) return doc;
  const { layers, objects } = adapter.autotile(doc, layer, cells);
  return layers === doc.layers && objects === doc.objects ? doc : { ...doc, layers, objects };
}

const objectOn = (doc: SceneDoc, layer: string, { x, y }: Cell, asset: string): string | undefined =>
  Object.keys(doc.objects).find((id) => {
    const { pose, ...object } = doc.objects[id]!;
    return object.layer === layer && object.asset === asset && pose.x === x && pose.y === y;
  });

/** Paint `asset` on a cell, in its first drawn facing unless one is given. A creator lock is the store's business. */
export function paint(
  doc: SceneDoc,
  adapter: SceneRules,
  layer: string,
  cell: Cell,
  asset: string,
  facing?: string,
): SceneDoc {
  if (!isOpen(doc, adapter, cell)) return doc;
  if (doc.layers[layer]?.kind === 'objects') {
    const point = adapter.snap(cell, adapter.placement(asset));
    if (objectOn(doc, layer, point, asset)) return doc;
    const id = nextObjectId(doc);
    return { ...doc, objects: { ...doc.objects, [id]: { asset, layer, pose: point, rotation: 0 } } };
  }
  const key = cellKey(cell);
  const current = doc.layers[layer]?.tiles?.[key];
  const nextFacing = facing ?? adapter.facings(asset)[0];
  if (current?.asset === asset && current.facing === nextFacing) return doc;
  const tile: SceneTile = { asset, ...(nextFacing === undefined ? {} : { facing: nextFacing }) };
  return joined(
    withTiles(doc, layer, (tiles) => {
      tiles[key] = tile;
    }),
    adapter,
    layer,
    [key],
  );
}

/**
 * The document with an asset on a cell, on the layer its pack gives it, and that piece. It keeps which of the game's
 * cards it came from, for several can have one asset. Nothing where it cannot be, or where a locked piece is.
 */
export function put(
  doc: SceneDoc,
  { adapter, layerFor }: Pick<MapPack, 'adapter' | 'layerFor'>,
  cell: Cell,
  asset: string,
  item?: string,
): { doc: SceneDoc; ref: TileRef } | undefined {
  const layer = layerFor(asset);
  const models = adapter.id === SCENE_MODEL_PACK_ADAPTER;
  if (!models && doc.layers[layer]?.kind !== 'tiles') return undefined;
  /* A scene of models may not have its layer yet. */
  const ready = doc.layers[layer]
    ? doc
    : { ...doc, layers: { ...doc.layers, [layer]: { kind: 'objects' as const, order: 0 } } };
  const there = tileAt(ready, { layer, cell: cellKey(cell) });
  if (there && thingOf(there).locked) return undefined;
  const next = paint(ready, adapter, layer, cell, asset);
  const objectId = models ? objectOn(next, layer, adapter.snap(cell, adapter.placement(asset)), asset) : undefined;
  const ref = { layer, cell: cellKey(cell), ...(objectId === undefined ? {} : { objectId }) };
  const piece = tileAt(next, ref);
  if (piece?.asset !== asset) return undefined;
  if (piece.props?.item === item && piece.props?.scattered === undefined) return { doc: next, ref };
  const known = withPiece(next, ref, (piece) => {
    const props = { ...piece.props, item };
    if (item === undefined) delete props.item;
    return { ...piece, props };
  });
  return { doc: known, ref };
}

export function erase(doc: SceneDoc, adapter: SceneRules, ref: TileRef): SceneDoc {
  if (!tileAt(doc, ref)) return doc;
  if (ref.objectId) {
    const objects = { ...doc.objects };
    delete objects[ref.objectId];
    return { ...doc, objects };
  }
  return joined(
    withTiles(doc, ref.layer, (tiles) => {
      delete tiles[ref.cell];
    }),
    adapter,
    ref.layer,
    [ref.cell],
  );
}

/** Move a piece to another cell of its layer; a taken or off-map cell refuses, so a drag never swallows a piece. */
export function move(doc: SceneDoc, adapter: SceneRules, ref: TileRef, to: Cell): SceneDoc {
  const tile = tileAt(doc, ref);
  const key = cellKey(to);
  if (ref.objectId) {
    const object = doc.objects[ref.objectId];
    if (!object || key === ref.cell || !isOpen(doc, adapter, to)) return doc;
    const point = adapter.snap(to, adapter.placement(object.asset));
    const moved = owned({ ...object, pose: { ...object.pose, ...point } });
    delete moved.lockedBy;
    return { ...doc, objects: { ...doc.objects, [ref.objectId]: moved } };
  }
  if (!tile || key === ref.cell || !isOpen(doc, adapter, to) || tileAt(doc, { layer: ref.layer, cell: key }))
    return doc;
  const moved: SceneTile = { ...tile };
  delete moved.lockedBy;
  return joined(
    withTiles(doc, ref.layer, (tiles) => {
      delete tiles[ref.cell];
      tiles[key] = moved;
    }),
    adapter,
    ref.layer,
    [ref.cell, key],
  );
}

/** Move pieces together by a number of cells, and say where they are then. Nothing where one of them cannot go. */
export function moveAll(
  doc: SceneDoc,
  adapter: SceneRules,
  refs: readonly TileRef[],
  by: Cell,
): { doc: SceneDoc; refs: TileRef[] } | undefined {
  const to = ({ cell }: TileRef) => {
    const { x, y } = parseCell(cell);
    return { x: x + by.x, y: y + by.y };
  };
  /* The one in front goes first, so that each finds the cell of the next one free. */
  const ahead = ({ cell }: TileRef) => {
    const { x, y } = parseCell(cell);
    return x * by.x + y * by.y;
  };
  let next = doc;
  for (const ref of by.x || by.y ? [...refs].sort((a, b) => ahead(b) - ahead(a)) : []) {
    const moved = move(next, adapter, ref, to(ref));
    if (moved === next) return undefined;
    next = moved;
  }
  return { doc: next, refs: refs.map((ref) => ({ ...ref, cell: cellKey(to(ref)) })) };
}

/** Turn a piece to its next drawn facing; a piece drawn once does not turn. */
export function rotate(doc: SceneDoc, adapter: SceneRules, ref: TileRef): SceneDoc {
  const tile = tileAt(doc, ref);
  if (!tile) return doc;
  if (ref.objectId) {
    const object = doc.objects[ref.objectId];
    if (!object) return doc;
    return {
      ...doc,
      objects: { ...doc.objects, [ref.objectId]: owned({ ...object, rotation: ((object.rotation ?? 0) + 90) % 360 }) },
    };
  }
  const facings = adapter.facings(tile.asset);
  if (facings.length < 2) return doc;
  const next = facings[(facings.indexOf(tile.facing ?? facings[0]!) + 1) % facings.length]!;
  return joined(
    withTiles(doc, ref.layer, (tiles) => {
      tiles[ref.cell] = { ...tile, facing: next };
    }),
    adapter,
    ref.layer,
    [ref.cell],
  );
}

/** Turn a piece one drawn facing for each quarter of a circle nearest to this angle, clockwise as it is drawn. */
export function turnBy(doc: SceneDoc, adapter: SceneRules, ref: TileRef, clockwise: number): SceneDoc {
  const ways = ref.objectId ? 4 : adapter.facings(tileAt(doc, ref)?.asset ?? '').length || 1;
  let next = doc;
  for (let left = ((-Math.round(clockwise / 90) % ways) + ways) % ways; left > 0; left -= 1)
    next = rotate(next, adapter, ref);
  return next;
}

/**
 * Copy a piece to the nearest free cell of its layer; returns where it went, or nothing when the layer is full. What
 * shares the cell of a model, such as the floor it stands on, may be on the cell of its copy too.
 */
export function duplicate(
  doc: SceneDoc,
  adapter: SceneRules,
  ref: TileRef,
  /** The piece the copy goes beside, when not its own. */
  near: TileRef = ref,
): { doc: SceneDoc; ref?: TileRef } {
  const tile = tileAt(doc, ref);
  if (!tile) return { doc };
  const from = parseCell(near.cell);
  const model = ref.objectId === undefined ? undefined : doc.objects[ref.objectId];
  const on = ({ x, y }: Cell) =>
    Object.entries(doc.objects).filter(([, { layer, pose }]) => layer === ref.layer && pose.x === x && pose.y === y);
  const shared = model && on(model.pose).flatMap(([id, { asset }]) => (id === ref.objectId ? [] : asset));
  const reach = Math.max(doc.bounds?.width ?? 8, doc.bounds?.height ?? 8);
  for (let ring = 1; ring <= reach; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const cell = { x: from.x + dx, y: from.y + dy };
        if (model) {
          const point = adapter.snap(cell, adapter.placement(model.asset));
          if (!isOpen(doc, adapter, point) || on(point).some(([, { asset }]) => !shared!.includes(asset))) continue;
          const id = nextObjectId(doc);
          const copy = owned({ ...model, pose: { ...model.pose, ...point } });
          delete copy.lockedBy;
          return {
            doc: { ...doc, objects: { ...doc.objects, [id]: copy } },
            ref: { layer: ref.layer, cell: cellKey(point), objectId: id },
          };
        }
        if (!isOpen(doc, adapter, cell) || tileAt(doc, { layer: ref.layer, cell: cellKey(cell) })) continue;
        const key = cellKey(cell);
        const copy = { ...tile };
        delete copy.lockedBy;
        return {
          doc: joined(
            withTiles(doc, ref.layer, (tiles) => {
              tiles[key] = copy;
            }),
            adapter,
            ref.layer,
            [key],
          ),
          ref: { layer: ref.layer, cell: key },
        };
      }
    }
  }
  return { doc };
}

/** Tile layers front to back, so a tap picks what is drawn on top. */
export function tileLayersFrontToBack(doc: SceneDoc): string[] {
  return Object.entries(doc.layers)
    .filter(([, layer]) => layer.kind === 'tiles')
    .sort(([, a], [, b]) => b.order - a.order)
    .map(([id]) => id);
}

/** Undo and redo over whole documents: a scene is small, and a snapshot can never replay wrongly. */
export type History = { past: SceneDoc[]; present: SceneDoc; future: SceneDoc[] };

const LIMIT = 200;

export const historyOf = (doc: SceneDoc): History => ({ past: [], present: doc, future: [] });

export function record(history: History, doc: SceneDoc): History {
  if (doc === history.present) return history;
  return { past: [...history.past, history.present].slice(-LIMIT), present: doc, future: [] };
}

export function undo(history: History): History {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future };
}
