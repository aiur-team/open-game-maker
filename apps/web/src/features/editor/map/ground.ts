import type { SceneDoc } from '@ogm/contracts/browser';

import type { Cell } from './edit';
import { cellCorners, type MapPack } from './pack';

/** The least room between two dots, on the screen. */
const DOTS_PX = 12;

/** A dot at each corner of a cell, as on the boards, so empty cells still read as places to paint (V2SceneNew.dc.html). */
export function drawGround(
  context: CanvasRenderingContext2D,
  pack: MapPack,
  doc: SceneDoc,
  scale: number,
  color: string,
) {
  if (!doc.bounds) return;
  const { width, height } = doc.bounds;
  const corner = (x: number, y: number) => pack.cellCenter(doc, { x: x - 0.5, y: y - 0.5 });
  const [first, next] = [corner(0, 0), corner(1, 0)];
  /* On a map seen from far away only some corners have one. */
  const step = Math.ceil(DOTS_PX / (Math.hypot(next.x - first.x, next.y - first.y) * scale));
  const dot = { width: 1.5 / scale, height: 2 / scale };
  context.fillStyle = color;
  for (let x = 0; x <= width; x += step)
    for (let y = 0; y <= height; y += step) {
      const point = corner(x, y);
      context.fillRect(point.x - dot.width / 2, point.y - dot.height / 2, dot.width, dot.height);
    }
}

/** The path of a cell's edge. */
export function cellShape(context: CanvasRenderingContext2D, pack: MapPack, doc: SceneDoc, cell: Cell) {
  context.beginPath();
  for (const { x, y } of cellCorners(pack, doc, cell)) context.lineTo(x, y);
  context.closePath();
}

export function outlineCell(
  context: CanvasRenderingContext2D,
  pack: MapPack,
  doc: SceneDoc,
  cell: Cell,
  scale: number,
  color: string,
) {
  cellShape(context, pack, doc, cell);
  context.lineWidth = 3 / scale;
  context.strokeStyle = color;
  context.stroke();
}
