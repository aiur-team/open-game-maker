import type { SceneDoc } from '@ogm/contracts/browser';

import type { MapPack } from './pack';

/** A way in fractions of cells, as the board "trail" draws it: a dot where it begins, a ring where it ends. */
export function drawTrail(
  context: CanvasRenderingContext2D,
  pack: MapPack,
  doc: SceneDoc,
  points: readonly (readonly [number, number])[],
  scale: number,
  color: (name: string) => string,
): void {
  const way = points.map(([x, y]) => pack.cellCenter(doc, { x, y }));
  const [first, last] = [way[0], way.at(-1)];
  if (!first || !last) return;
  const px = 1 / scale;
  context.save();
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(first.x, first.y);
  way.slice(1).forEach(({ x, y }, index) => {
    const from = way[index]!;
    context.quadraticCurveTo(from.x, from.y, (from.x + x) / 2, (from.y + y) / 2);
  });
  context.lineTo(last.x, last.y);
  context.strokeStyle = color('--map-ink');
  context.globalAlpha = 0.55;
  context.lineWidth = 9 * px;
  context.stroke();
  context.globalAlpha = 1;
  context.strokeStyle = context.fillStyle = color('--ogm-role-working');
  context.lineWidth = 4 * px;
  context.setLineDash([px, 9 * px]);
  context.stroke();
  context.setLineDash([]);
  context.beginPath();
  context.arc(first.x, first.y, 7 * px, 0, 2 * Math.PI);
  context.fill();
  context.beginPath();
  context.arc(last.x, last.y, 8 * px, 0, 2 * Math.PI);
  context.fillStyle = color('--map-ink');
  context.fill();
  context.stroke();
  context.restore();
}
