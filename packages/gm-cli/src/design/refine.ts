import type { Part } from './scaffold.js';

/** Refine vision-estimated non-text boxes against nearby image edges. */
export function refineParts(parts: Part[], data: Uint8Array, width: number, height: number): Part[] {
  if (data.length !== width * height * 3) throw new Error('invalid RGB image dimensions');
  const delta = (a: number, b: number) =>
    Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!) + Math.abs(data[a + 2]! - data[b + 2]!);
  const edge = (vertical: boolean, estimate: number, from: number, to: number, limit: number) => {
    // A box on the image border keeps it: snapping inward would shrink a full-screen part inside its own frame.
    if (estimate <= 0 || estimate >= limit) return estimate;
    let best = estimate,
      bestScore = 0;
    for (let position = Math.max(1, estimate - 4); position <= Math.min(limit - 1, estimate + 4); position++) {
      let sum = 0;
      for (let i = from; i < to; i++) {
        const pixel = vertical ? (i * width + position) * 3 : (position * width + i) * 3;
        sum += delta(pixel, pixel - (vertical ? 3 : width * 3));
      }
      if (sum > bestScore && sum >= (to - from) * 30) {
        best = position;
        bestScore = sum;
      }
    }
    return best;
  };
  return parts.map((part) => {
    if (part.kind === 'text') return part;
    const left = edge(true, part.x, part.y, part.y + part.height, width);
    const right = edge(true, part.x + part.width, part.y, part.y + part.height, width);
    const top = edge(false, part.y, part.x, part.x + part.width, height);
    const bottom = edge(false, part.y + part.height, part.x, part.x + part.width, height);
    return right > left && bottom > top
      ? { ...part, x: left, y: top, width: right - left, height: bottom - top }
      : part;
  });
}
