/** Measurements are in source image pixels. Semantic names are assigned separately. */
export type Region = { x: number; y: number; width: number; height: number; color: string; pixels: number };
export type Color = { hex: string; pixels: number };

const hex = (rgb: number[]) => `#${rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;

/** Deterministic k-means over a bounded sample, with farthest-point seeds. */
export function palette(data: Uint8Array, count = 8): Color[] {
  const samples: number[][] = [];
  const step = Math.max(1, Math.floor(data.length / 3 / 20000));
  for (let i = 0; i + 2 < data.length; i += step * 3) samples.push([data[i]!, data[i + 1]!, data[i + 2]!]);
  if (!samples.length) return [];
  const distance = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + (v - b[i]!) ** 2, 0);
  const centers = [samples[0]!.slice()];
  while (centers.length < count) {
    let best = samples[0]!;
    let max = -1;
    for (const pixel of samples) {
      const d = Math.min(...centers.map((center) => distance(pixel, center)));
      if (d > max) {
        max = d;
        best = pixel;
      }
    }
    if (max === 0) break;
    centers.push(best.slice());
  }
  let counts = centers.map(() => 0);
  for (let iteration = 0; iteration < 12; iteration++) {
    const sums = centers.map(() => [0, 0, 0]);
    counts = centers.map(() => 0);
    for (const pixel of samples) {
      let nearest = 0;
      for (let i = 1; i < centers.length; i++)
        if (distance(pixel, centers[i]!) < distance(pixel, centers[nearest]!)) nearest = i;
      counts[nearest]!++;
      for (let c = 0; c < 3; c++) sums[nearest]![c]! += pixel[c]!;
    }
    for (let i = 0; i < centers.length; i++) if (counts[i]) centers[i] = sums[i]!.map((sum) => sum / counts[i]!);
  }
  return centers.map((c, i) => ({ hex: hex(c), pixels: counts[i]! })).sort((a, b) => b.pixels - a.pixels);
}

/** Connected same-colour regions; small antialiasing differences are quantized together. */
export function regions(data: Uint8Array, width: number, height: number): Region[] {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    data.length !== width * height * 3
  )
    throw new Error('invalid RGB image dimensions');
  const total = width * height;
  const labels = new Int32Array(total).fill(-1);
  const quantize = (p: number) => ((data[p * 3]! >> 4) << 8) | ((data[p * 3 + 1]! >> 4) << 4) | (data[p * 3 + 2]! >> 4);
  const queue = new Int32Array(total);
  const result: Region[] = [];
  for (let start = 0; start < total; start++) {
    if (labels[start] !== -1) continue;
    const color = quantize(start);
    let head = 0,
      tail = 0,
      minX = width,
      minY = height,
      maxX = 0,
      maxY = 0;
    let red = 0,
      green = 0,
      blue = 0;
    queue[tail++] = start;
    labels[start] = start;
    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      const y = Math.floor(p / width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      red += data[p * 3]!;
      green += data[p * 3 + 1]!;
      blue += data[p * 3 + 2]!;
      const add = (q: number) => {
        if (labels[q] === -1 && quantize(q) === color) {
          labels[q] = start;
          queue[tail++] = q;
        }
      };
      if (x > 0) add(p - 1);
      if (x + 1 < width) add(p + 1);
      if (y > 0) add(p - width);
      if (y + 1 < height) add(p + width);
    }
    if (tail >= Math.max(16, total * 0.0001) && maxX - minX >= 3 && maxY - minY >= 3)
      result.push({
        x: minX,
        y: minY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
        color: hex([red / tail, green / tail, blue / tail]),
        pixels: tail,
      });
  }
  return result.sort((a, b) => b.pixels - a.pixels).slice(0, 100);
}

/** Strong horizontal and vertical edges, ranked by the number of contrasting pixels. */
export function edges(data: Uint8Array, width: number, height: number): { x: number[]; y: number[] } {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    data.length !== width * height * 3
  )
    throw new Error('invalid RGB image dimensions');
  const columns = new Uint32Array(width),
    rows = new Uint32Array(height);
  const difference = (a: number, b: number) =>
    Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!) + Math.abs(data[a + 2]! - data[b + 2]!);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3;
      if (x && difference(p, p - 3) >= 90) columns[x]!++;
      if (y && difference(p, p - width * 3) >= 90) rows[y]!++;
    }
  const peaks = (scores: Uint32Array, extent: number) => {
    const picked: number[] = [];
    const candidates = Array.from(scores, (score, index) => ({ score, index }))
      .filter(({ score }) => score >= Math.max(4, extent * 0.04))
      .sort((a, b) => b.score - a.score || a.index - b.index);
    for (const { index } of candidates) {
      if (picked.every((other) => Math.abs(other - index) > 2)) picked.push(index);
      if (picked.length === 40) break;
    }
    return picked.sort((a, b) => a - b);
  };
  return { x: peaks(columns, height), y: peaks(rows, width) };
}
