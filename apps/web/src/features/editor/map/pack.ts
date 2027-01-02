import {
  cellAt,
  cellCenter,
  IMAGE_ANCHOR_Y,
  isoSceneAdapter,
  sceneDrawList,
  sceneExtent,
  type SceneDrawPiece as SpriteDrawPiece,
} from '@gm/sdk/iso';
import {
  isSceneItemAsset,
  SCENE_MODEL_PACK_ADAPTER,
  type SceneDoc,
  type ScenePackAdapter,
} from '@ogm/contracts/browser';
import { fromTheSide, modelPack } from './model-pack';

import type { Cell, SceneRules, TileRef } from './edit';

export type Point = { x: number; y: number };
export type Sprites = Record<string, { facings: Record<string, string>; model?: string }>;
export type SceneDrawPiece = SpriteDrawPiece & { rotation?: number };
/** The value of a colour token. */
export type ReadToken = (name: string) => string;
/** Reads the colours of an element, or of the editor's board, which the map lies outside of. */
export function colorsOf(element = document.querySelector('.ogm-board')): ReadToken {
  const style = getComputedStyle(element ?? document.documentElement);
  return (name) => style.getPropertyValue(name).trim();
}
export type PlainPiece = Pick<SceneDrawPiece, 'asset' | 'x' | 'y' | 'center'>;

/**
 * What the map maker needs from a scene's pack (#1209): its placement rules and how to draw and pick its pieces. The
 * editor itself knows no pack; a scene opens only when its `packAdapter` has an entry here.
 */
export type MapPack = {
  adapter: SceneRules;
  /** Its pieces look one way only, so they have no control to turn them. */
  isFixed?: boolean;
  /** Visible pieces back to front, positioned in map pixels. */
  draw(doc: SceneDoc): SceneDrawPiece[];
  /** Draws a piece without an image in its own way. False when it has none. */
  drawPlain?(context: CanvasRenderingContext2D, doc: SceneDoc, piece: PlainPiece, token: ReadToken): boolean;
  extent(doc: SceneDoc): { left: number; top: number; width: number; height: number };
  cellAt(doc: SceneDoc, point: Point): Cell | undefined;
  cellCenter(doc: SceneDoc, cell: Cell): Point;
  /** How far above its cell centre a piece's image starts, for drawing a piece that is not in the scene yet. */
  anchorY: number;
  /** The tile layer a piece goes on (one of `groups`). */
  layerFor(asset: string): string;
  /** The tray's groups, in order. */
  groups: readonly string[];
};

/** One quarter turn after the other. */
export const FACING_ORDER = ['E', 'N', 'W', 'S'];

/** The pack adapters whose scenes are drawn on the SDK's isometric grid. */
const ISO_SCENE_ADAPTERS: readonly string[] = ['smallscaleint'];

function isoPack(packAdapter: string, sprites: Sprites): MapPack {
  const rules = isoSceneAdapter(packAdapter);
  const adapter: ScenePackAdapter = {
    ...rules,
    /* Turn only to facings the game locked an image for; the adapter alone would offer all four. */
    facings: (asset) => {
      const drawn = sprites[asset]?.facings;
      return drawn ? FACING_ORDER.filter((facing) => drawn[facing]) : rules.facings(asset);
    },
  };
  return {
    adapter,
    draw: sceneDrawList,
    extent: sceneExtent,
    cellAt,
    cellCenter: (doc, cell) => cellCenter(doc, cell.x, cell.y),
    anchorY: IMAGE_ANCHOR_Y,
    layerFor: (asset) => rules.layerFor(asset),
    groups: ['floor', 'wall', 'decor', 'roof'],
  };
}

/** With `side`, a scene of models is drawn as the level seen from the side that it is. */
export function packFor(doc: SceneDoc, sprites: Sprites, side = false): MapPack | undefined {
  if (ISO_SCENE_ADAPTERS.includes(doc.packAdapter)) return isoPack(doc.packAdapter, sprites);
  if (doc.packAdapter !== SCENE_MODEL_PACK_ADAPTER) return undefined;
  return side ? fromTheSide(modelPack(doc)) : modelPack(doc);
}

/** Whether a scene of this pack can show an asset: one of models its models and plain blocks, the others a drawn side. */
export function canDraw({ adapter }: MapPack, sprites: Sprites, asset: string): boolean {
  const sprite = sprites[asset];
  if (adapter.id === SCENE_MODEL_PACK_ADAPTER) return isSceneItemAsset(asset) || sprite?.model !== undefined;
  return sprite !== undefined && Object.keys(sprite.facings).length > 0;
}

/** The assets a map can draw, by the layer they go to. */
export function assetsByGroup(pack: MapPack, sprites: Sprites): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  for (const asset of Object.keys(sprites).sort())
    if (canDraw(pack, sprites, asset)) (groups[pack.layerFor(asset)] ??= []).push(asset);
  return groups;
}

/** A cell's corners, from the pack's own cell centres there (a diamond on an iso grid). */
export const cellCorners = (pack: MapPack, doc: SceneDoc, { x, y }: Cell): Point[] =>
  (
    [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ] as const
  ).map(([dx, dy]) => pack.cellCenter(doc, { x: x + dx, y: y + dy }));

/** How wide a cell is on the map. */
export function cellWidth(pack: MapPack, doc: SceneDoc): number {
  const xs = cellCorners(pack, doc, { x: 0, y: 0 }).map(({ x }) => x);
  return Math.max(...xs) - Math.min(...xs);
}

/** One piece as it is drawn. Nothing around it changes that, so the rest of the scene is not drawn for it. */
export function drawPiece(
  pack: MapPack,
  doc: SceneDoc,
  { layer, cell, objectId }: TileRef,
): SceneDrawPiece | undefined {
  const { tiles, ...on } = doc.layers[layer] ?? { kind: 'objects', order: 0 };
  const tile = objectId === undefined ? tiles?.[cell] : undefined;
  const object = objectId === undefined ? undefined : doc.objects[objectId];
  const [piece] = pack.draw({
    ...doc,
    layers: { [layer]: tile ? { ...on, tiles: { [cell]: tile } } : on },
    objects: object ? { [objectId!]: object } : {},
  });
  return piece;
}

/** `t1:pack/tiles/environment/chest-a1@2026-11-01` → `Chest a1`, for labels a screen reader reads. */
export function assetName(asset: string): string {
  const name = (asset.split('/').at(-1) ?? asset).replace(/@.*$|^item:/g, '').replace(/[-_]+/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Labels for a set of pieces, naming the pack where two packs share a piece name. */
export function assetLabels(assets: readonly string[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const asset of assets) counts.set(assetName(asset), (counts.get(assetName(asset)) ?? 0) + 1);
  return new Map(
    assets.map((asset) => {
      const name = assetName(asset);
      const pack = asset.replace(/^t\d:/, '').split('/')[0]!.replace(/[-_]+/g, ' ');
      return [asset, counts.get(name)! > 1 ? `${name}, ${pack}` : name];
    }),
  );
}
