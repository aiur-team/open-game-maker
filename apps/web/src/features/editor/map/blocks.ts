import {
  editorItems,
  isSceneItemAsset,
  sceneItemAsset,
  type EditorCategory,
  type EditorItem,
  type SceneDoc,
} from '@ogm/contracts/browser';

import { ELEVATION_PIXELS_PER_UNIT } from './model-projection';
import {
  assetName,
  cellCorners,
  type MapPack,
  type Point,
  type PlainPiece,
  type ReadToken,
  type SceneDrawPiece,
} from './pack';

type Block = { label: string; look?: EditorItem['block'] };
/** What a game says of its items without an asset, by what stands for an asset in the scene. */
export type Blocks = Readonly<Record<string, Block>>;

const PLAIN_HEIGHT = 0.5;

export const blocksOf = (categories: readonly EditorCategory[] = []): Blocks =>
  Object.fromEntries(
    categories
      .flatMap(editorItems)
      .filter(({ asset }) => asset === undefined)
      .map(({ id, label, block }) => [sceneItemAsset(id), { label, look: block }]),
  );

const heightOf = (blocks: Blocks, asset: string) =>
  isSceneItemAsset(asset) ? (blocks[asset]?.look?.height ?? PLAIN_HEIGHT) : 0;

/** On one cell a flat block lies under a tall one, whichever was painted first. */
const inDrawOrder = (pieces: readonly SceneDrawPiece[], blocks: Blocks): SceneDrawPiece[] =>
  [...pieces].sort((a, b) => a.depth - b.depth || heightOf(blocks, a.asset) - heightOf(blocks, b.asset));

/** A pack that draws the pieces without an asset as their blocks. */
export const withBlocks = (pack: MapPack, blocks: Blocks): MapPack => ({
  ...pack,
  draw: (doc) => inDrawOrder(pack.draw(doc), blocks),
  drawPlain(context, doc, piece, token) {
    if (!isSceneItemAsset(piece.asset)) return false;
    drawBlock(context, pack, doc, piece, blocks, token);
    return true;
  },
});

/** A piece without an asset: a block on its cell in its item's colour, with the item's name when it has no colour. */
function drawBlock(
  context: CanvasRenderingContext2D,
  pack: MapPack,
  doc: SceneDoc,
  { asset, x, y, center }: PlainPiece,
  blocks: Blocks,
  token: ReadToken,
) {
  const { label, look } = blocks[asset] ?? { label: assetName(asset) };
  const color = look?.color ?? token('--editor-shape');
  const height = look?.height ?? PLAIN_HEIGHT;
  const ink = token('--map-ink');
  const lift = pack.cellCenter(doc, { x, y }).y - center.y;
  const [back, right, front, left] = cellCorners(pack, doc, { x, y }).map((at) => ({ x: at.x, y: at.y - lift })) as [
    Point,
    Point,
    Point,
    Point,
  ];
  const up = ({ x, y }: Point) => ({ x, y: y - height * ELEVATION_PIXELS_PER_UNIT });
  const face = (points: readonly Point[], shade: number) => {
    context.beginPath();
    for (const point of points) context.lineTo(point.x, point.y);
    context.closePath();
    context.fillStyle = color;
    context.fill();
    /* The piece in hand is see-through already. */
    const { globalAlpha } = context;
    context.globalAlpha = globalAlpha * shade;
    context.fillStyle = ink;
    context.fill();
    context.globalAlpha = globalAlpha;
  };
  if (height > 0) {
    face([left, front, up(front), up(left)], 0.4);
    face([front, right, up(right), up(front)], 0.25);
  }
  face([back, right, front, left].map(up), 0);
  if (look) return;
  const middle = up({ x: center.x, y: center.y });
  context.font = '600 18px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = ink;
  context.fillText(label, middle.x, middle.y, right.x - left.x);
}
