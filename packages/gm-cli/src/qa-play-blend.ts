/**
 * The colour at `index` of one RGB thumbnail lies within the colours of the cells around (x, y) in `around` (`size`
 * cells square), as a mix of them would: the picture shifted by a pixel or less (a camera settling, the page nudging
 * the frame), not a change (#4382).
 */
export function blendOfNeighbours(
  colour: Buffer,
  index: number,
  around: Buffer,
  x: number,
  y: number,
  size: number,
): boolean {
  for (let channel = 0; channel < 3; channel += 1) {
    let [low, high] = [255, 0];
    for (let ny = Math.max(0, y - 1); ny <= Math.min(size - 1, y + 1); ny += 1)
      for (let nx = Math.max(0, x - 1); nx <= Math.min(size - 1, x + 1); nx += 1) {
        const value = around[(ny * size + nx) * 3 + channel]!;
        [low, high] = [Math.min(low, value), Math.max(high, value)];
      }
    if (colour[index + channel]! < low - 16 || colour[index + channel]! > high + 16) return false;
  }
  return true;
}

/** Cell (x, y) of thumbnails `a` and `b` changed only as a nudge would: each shot's colour is a blend of the other's. */
export const nudged = (a: Buffer, b: Buffer, x: number, y: number, size: number) =>
  blendOfNeighbours(b, (y * size + x) * 3, a, x, y, size) && blendOfNeighbours(a, (y * size + x) * 3, b, x, y, size);
