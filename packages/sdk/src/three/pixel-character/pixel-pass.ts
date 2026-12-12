export interface PixelPassOptions {
  /** RGB colors in #rrggbb form. */
  palette: readonly string[];
  /** One-pixel outer silhouette; null disables it. Defaults to black. */
  outline?: string | null;
  /** Number of brightness levels before palette matching. Defaults to four. */
  shadingBands?: number;
}

type Rgb = readonly [number, number, number];
interface PaletteNode {
  index: number;
  axis: 0 | 1 | 2;
  left: PaletteNode | null;
  right: PaletteNode | null;
}

function color(value: string): Rgb {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Invalid color: ${value}`);
  return [
    Number.parseInt(value.slice(1, 3), 16),
    Number.parseInt(value.slice(3, 5), 16),
    Number.parseInt(value.slice(5, 7), 16),
  ];
}

/** Apply a hard-alpha pixel finish in place to canvas ImageData. */
export function createPixelPass(
  options: PixelPassOptions,
): (data: Uint8ClampedArray, width: number, height: number) => void {
  if (options.palette.length === 0) throw new Error('Pixel palette must not be empty');
  const palette = options.palette.map(color);
  const outline = options.outline === null ? null : color(options.outline ?? '#000000');
  const bands = options.shadingBands ?? 4;
  if (!Number.isInteger(bands) || bands < 2 || bands > 256)
    throw new Error('Shading bands must be an integer from 2 to 256');
  let mask = new Uint8Array(0);
  // A bounded cache avoids re-scanning a large palette for colors repeated across frames.
  const nearest = new Map<number, Rgb>();
  // For new colors after the cache fills, search the palette by color space rather than scanning it all.
  function tree(indices: number[], depth: number): PaletteNode | null {
    if (!indices.length) return null;
    const axis = (depth % 3) as 0 | 1 | 2;
    indices.sort((a, b) => palette[a]![axis] - palette[b]![axis] || a - b);
    const middle = Math.floor(indices.length / 2);
    return {
      index: indices[middle]!,
      axis,
      left: tree(indices.slice(0, middle), depth + 1),
      right: tree(indices.slice(middle + 1), depth + 1),
    };
  }
  const paletteTree = tree(
    palette.map((_, index) => index),
    0,
  );
  const target = [0, 0, 0];
  let bestIndex = 0;
  let bestDistance = Infinity;
  function search(node: PaletteNode | null): void {
    if (!node) return;
    const candidate = palette[node.index]!;
    const distance =
      (target[0]! - candidate[0]) ** 2 + (target[1]! - candidate[1]) ** 2 + (target[2]! - candidate[2]) ** 2;
    if (distance < bestDistance || (distance === bestDistance && node.index < bestIndex)) {
      bestIndex = node.index;
      bestDistance = distance;
    }
    const delta = target[node.axis]! - candidate[node.axis];
    search(delta < 0 ? node.left : node.right);
    if (delta * delta <= bestDistance) search(delta < 0 ? node.right : node.left);
  }

  return (data, width, height) => {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      data.length !== width * height * 4
    )
      throw new Error('Pixel dimensions do not match ImageData');
    const count = width * height;
    if (mask.length !== count) mask = new Uint8Array(count);
    for (let pixel = 0; pixel < count; pixel += 1) {
      const at = pixel * 4;
      if (data[at + 3]! < 128) {
        mask[pixel] = 0;
        data[at] = data[at + 1] = data[at + 2] = data[at + 3] = 0;
        continue;
      }
      mask[pixel] = 1;
      const r = data[at]!;
      const g = data[at + 1]!;
      const b = data[at + 2]!;
      const key = r * 65536 + g * 256 + b;
      let best = nearest.get(key);
      if (!best) {
        const peak = Math.max(r, g, b);
        const factor = peak === 0 ? 0 : (Math.round((peak / 255) * (bands - 1)) * 255) / ((bands - 1) * peak);
        target[0] = r * factor;
        target[1] = g * factor;
        target[2] = b * factor;
        bestIndex = 0;
        bestDistance = Infinity;
        search(paletteTree);
        best = palette[bestIndex]!;
        if (nearest.size < 32768) nearest.set(key, best);
      }
      data[at] = best[0];
      data[at + 1] = best[1];
      data[at + 2] = best[2];
      data[at + 3] = 255;
    }
    if (!outline) return;
    for (let pixel = 0; pixel < count; pixel += 1) {
      if (mask[pixel]) continue;
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      if (
        (x > 0 && mask[pixel - 1]) ||
        (x + 1 < width && mask[pixel + 1]) ||
        (y > 0 && mask[pixel - width]) ||
        (y + 1 < height && mask[pixel + width])
      ) {
        const at = pixel * 4;
        data[at] = outline[0];
        data[at + 1] = outline[1];
        data[at + 2] = outline[2];
        data[at + 3] = 255;
      }
    }
  };
}
