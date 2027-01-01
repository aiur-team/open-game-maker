import type { SceneDoc } from '@ogm/contracts/browser';

import type { Cell } from './edit';
import { drawTrail } from './trail';
import { cellCorners, cellWidth, type MapPack } from './pack';

/** Cells to point out: what is wrong, and where the place is entered or left. */
export type Marks = {
  problems?: readonly Cell[];
  openings?: readonly Cell[];
  /** A way taken, over everything. */
  trail?: readonly (readonly [number, number])[];
};
type Mark = { cell: Cell; kind: 'problem' | 'opening' | 'loose'; depth: number };

/** Each marked cell once, back to front. An opening that is also a problem leads nowhere. */
export function marksOf({ problems = [], openings = [] }: Marks = {}): Mark[] {
  const marks = new Map<string, Mark>();
  const key = ({ x, y }: Cell) => `${x},${y}`;
  /* Over what lies in its own cell, and under what stands in the next. */
  const add = (cell: Cell, kind: Mark['kind']) => marks.set(key(cell), { cell, kind, depth: cell.x + cell.y + 0.5 });
  for (const cell of problems) add(cell, 'problem');
  for (const cell of openings) add(cell, marks.has(key(cell)) ? 'loose' : 'opening');
  return [...marks.values()].sort((a, b) => a.depth - b.depth);
}

/** Draws the marks that lie behind `depth`, each once: on the floor, and under what stands in front of them. */
export function markPen(
  context: CanvasRenderingContext2D,
  pack: MapPack,
  doc: SceneDoc,
  marks: Marks | undefined,
  scale: number,
  color: (name: string) => string,
): (depth: number) => void {
  const waiting = marksOf(marks);
  return (depth) => {
    while (waiting[0] && waiting[0].depth < depth) drawMark(context, pack, doc, waiting.shift()!, scale, color);
    if (depth === Infinity && marks?.trail) drawTrail(context, pack, doc, marks.trail, scale, color);
  };
}

/** As the board draws them: hatched orange, or an arch on green (on orange, where it leads nowhere). */
export function drawMark(
  context: CanvasRenderingContext2D,
  pack: MapPack,
  doc: SceneDoc,
  { cell, kind }: Mark,
  scale: number,
  color: (name: string) => string,
): void {
  const { x, y } = pack.cellCenter(doc, cell);
  const px = 1 / scale;
  context.save();
  context.beginPath();
  for (const corner of cellCorners(pack, doc, cell))
    context.lineTo(x + (corner.x - x) * 0.94, y + (corner.y - y) * 0.94);
  context.closePath();
  context.strokeStyle = context.fillStyle = color(kind === 'opening' ? '--green-b' : '--orange-b');
  context.globalAlpha = kind === 'problem' ? 0.3 : 0.22;
  context.fill();
  if (kind === 'problem') {
    context.save();
    context.clip();
    context.rotate(Math.PI / 4);
    context.globalAlpha = 0.6;
    const reach = cellWidth(pack, doc);
    const [across, along] = [(x + y) * Math.SQRT1_2, (y - x) * Math.SQRT1_2];
    /* One grid of stripes for all cells, so that they meet. */
    for (let at = Math.floor((across - reach) / (9 * px)) * 9 * px; at < across + reach; at += 9 * px)
      context.fillRect(at, along - reach, 4 * px, reach * 2);
    context.restore();
  }
  context.globalAlpha = 1;
  context.lineWidth = (kind === 'problem' ? 2.5 : 3) * px;
  context.stroke();
  if (kind !== 'problem') {
    /* The board's arch is for a cell 92 pixels wide, and never smaller than three quarters of that. */
    const size = Math.max((cellWidth(pack, doc) * scale) / 92, 0.75) * px;
    context.translate(x, y);
    context.scale(size, size);
    context.beginPath();
    context.moveTo(-11, 8);
    context.lineTo(-11, -7);
    context.arc(0, -7, 11, Math.PI, 0);
    context.lineTo(11, 8);
    context.closePath();
    context.fillStyle = color('--map-ink');
    context.fill();
    context.lineWidth = 3;
    context.stroke();
  }
  context.restore();
}
