import type { SceneDoc } from '@ogm/contracts/browser';

import type { View } from './open-map';
import { cellWidth, type MapPack, type SceneDrawPiece } from './pack';

/** The screen space that the editor's own bars cover, kept clear for the map. */
export type Inset = {
  top: number;
  bottom: number;
  left?: number;
  right?: number;
  /** The least and the most width of a cell. With it the map opens on what is drawn there, and not all in view. */
  cell?: readonly [least: number, most: number];
};

const PAD = 12;

/** What is drawn, or the floor of an empty scene, with room for a cell around it and for what is tall. */
function around(pack: MapPack, doc: SceneDoc, pieces: readonly SceneDrawPiece[], across: number) {
  const { width = 1, height = 1 } = doc.bounds ?? {};
  const corners = [0, width - 1].flatMap((x) => [0, height - 1].map((y) => pack.cellCenter(doc, { x, y })));
  const centers = pieces.length ? pieces.map(({ center }) => center) : corners;
  const xs = centers.map(({ x }) => x);
  const ys = centers.map(({ y }) => y);
  const [left, top] = [Math.min(...xs) - across, Math.min(...ys) - across];
  return { left, top, width: Math.max(...xs) + across - left, height: Math.max(...ys) + across / 2 - top };
}

/** Where the map is when it opens, between the bars. */
export function openingView(
  pack: MapPack,
  doc: SceneDoc,
  pieces: readonly SceneDrawPiece[],
  size: { width: number; height: number },
  { top, bottom, left = 0, right = 0, cell }: Inset,
): View {
  const room = {
    width: size.width - left - right - 2 * PAD,
    height: Math.max(80, size.height - top - bottom - 2 * PAD),
  };
  const across = cell ? cellWidth(pack, doc) : 0;
  const extent = cell ? around(pack, doc, pieces, across) : pack.extent(doc);
  const fit = Math.min(room.width / extent.width, room.height / extent.height, 1.5);
  const scale = cell ? Math.max(cell[0] / across, Math.min(fit, cell[1] / across)) : fit;
  return {
    scale,
    x: left + PAD + (room.width - extent.width * scale) / 2 - extent.left * scale,
    y: top + PAD + (room.height - extent.height * scale) / 2 - extent.top * scale,
  };
}
