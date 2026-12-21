import sharp from 'sharp';
import { PARITY_LIMITS, parityImage } from './parity-parts.js';
import { image, type Image, type Rect } from './score.js';

/** Side of the square tiles that cover the whole screen; a difference cannot average away over a matching background. */
export const TILE = 32;

/**
 * What a failing tile shows. A tile has content when enough of its pixels sit on a luminance edge (text, icons,
 * borders, images); a smooth glow or gradient has none. `missing`: the board has content the build lacks (a pane
 * or control not built); `extra`: the build has content the board lacks; `changed`: both have content that differs;
 * `background`: neither has content, so only the backdrop differs. Without this split a drifting background glow
 * fails every tile and the only region reported is "whole screen", which hid a missing pane (Kevin 12-17).
 */
export type TileKind = 'missing' | 'extra' | 'changed' | 'background';
export type TileResult = Rect & { ssim: number; meanColour: number; kind: TileKind };
export type Region = Rect & { where: string; tiles: number; kind: TileKind };
export type CompareReport = {
  version: 1;
  width: number;
  height: number;
  limits: typeof PARITY_LIMITS & { tile: number };
  tiles: number;
  failing: TileResult[];
  /** Failing tiles of one kind merged into connected boxes, in CSS pixels, with a rough screen position. */
  regions: Region[];
  /** Failing tiles counted by kind. */
  kinds: Record<TileKind, number>;
  frame: { ssim: number; meanColour: number };
  differences: string[];
  errors: string[];
  pass: boolean;
};

/** Split a `board | build | diff` sheet of three equal panels separated by `gutter` pixels. */
export async function sheetPanels(path: string, gutter = 20): Promise<[Image, Image]> {
  const meta = await sharp(path).metadata();
  const width = meta.width ?? 0,
    height = meta.height ?? 0;
  const panel = (width - 2 * gutter) / 3;
  if (!Number.isInteger(panel) || panel <= 0)
    throw new Error(`${path} is ${width}x${height}: not three equal panels with ${gutter}px gutters`);
  return Promise.all([
    image(path, { x: 0, y: 0, w: panel, h: height }),
    image(path, { x: panel + gutter, y: 0, w: panel, h: height }),
  ]);
}

function where(box: Rect, width: number, height: number): string {
  const cx = box.x + box.w / 2,
    cy = box.y + box.h / 2;
  const row = cy < height / 3 ? 'top' : cy < (2 * height) / 3 ? 'middle' : 'bottom';
  const col = cx < width / 3 ? 'left' : cx < (2 * width) / 3 ? 'centre' : 'right';
  return box.w >= width * 0.9 && box.h >= height * 0.9 ? 'whole screen' : `${row} ${col}`;
}

/** Share of a tile's pixels on a luminance edge above which it holds content rather than a smooth backdrop. */
export const CONTENT_EDGES = 0.02;

/** Share of the tile's pixels whose luminance step to the right or below exceeds 24 (the edge test in `metrics`). */
export function edgeShare(im: Image, box: Rect): number {
  const lum = (x: number, y: number) => {
    const i = (y * im.width + x) * 3;
    return 0.299 * im.pixels[i]! + 0.587 * im.pixels[i + 1]! + 0.114 * im.pixels[i + 2]!;
  };
  let edges = 0;
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const v = lum(x, y);
      const right = x + 1 < im.width ? Math.abs(v - lum(x + 1, y)) : 0;
      const below = y + 1 < im.height ? Math.abs(v - lum(x, y + 1)) : 0;
      if (right + below > 24) edges++;
    }
  return edges / (box.w * box.h);
}

function tileKind(design: Image, build: Image, box: Rect): TileKind {
  const a = edgeShare(design, box) > CONTENT_EDGES,
    b = edgeShare(build, box) > CONTENT_EDGES;
  return a && b ? 'changed' : a ? 'missing' : b ? 'extra' : 'background';
}

const ORDER: TileKind[] = ['missing', 'extra', 'changed', 'background'];

/** Merge failing tiles of the same kind that touch (8-neighbour) into boxes; structural kinds first, then by size. */
function merge(failing: TileResult[], width: number, height: number) {
  const key = (t: Rect) => `${t.x},${t.y}`;
  const left = new Map(failing.map((t) => [key(t), t]));
  const regions: Region[] = [];
  for (const start of failing) {
    if (!left.has(key(start))) continue;
    left.delete(key(start));
    const stack = [start];
    let x0 = start.x,
      y0 = start.y,
      x1 = start.x + start.w,
      y1 = start.y + start.h,
      tiles = 0;
    while (stack.length) {
      const t = stack.pop()!;
      tiles++;
      x0 = Math.min(x0, t.x);
      y0 = Math.min(y0, t.y);
      x1 = Math.max(x1, t.x + t.w);
      y1 = Math.max(y1, t.y + t.h);
      for (const dx of [-TILE, 0, TILE])
        for (const dy of [-TILE, 0, TILE]) {
          const next = left.get(`${t.x + dx},${t.y + dy}`);
          if (next && next.kind === start.kind) {
            left.delete(key(next));
            stack.push(next);
          }
        }
    }
    const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    regions.push({ ...box, where: where(box, width, height), tiles, kind: start.kind });
  }
  return regions.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.tiles - a.tiles);
}

/** A difference list says "none" when it is empty or only says none. */
export const saysNone = (differences: string[]) =>
  differences.length === 0 || differences.every((line) => /^(none|no differences?)\.?$/i.test(line.trim()));

/**
 * Compare a board and its build over the full screen, shell included: every tile must meet the parity limits.
 * `differences` is the worker's own list of what it sees in the heat map; "none" is accepted only on a pass.
 */
export function compareBoard(design: Image, build: Image, differences: string[] | undefined): CompareReport {
  const errors: string[] = [];
  const limits = { ...PARITY_LIMITS, tile: TILE };
  if (design.width !== build.width || design.height !== build.height) {
    errors.push(`board is ${design.width}x${design.height}, build is ${build.width}x${build.height}`);
    return {
      version: 1,
      width: design.width,
      height: design.height,
      limits,
      tiles: 0,
      failing: [],
      regions: [],
      kinds: { missing: 0, extra: 0, changed: 0, background: 0 },
      frame: { ssim: 0, meanColour: 255 },
      differences: differences ?? [],
      errors,
      pass: false,
    };
  }
  const { width, height } = design;
  const failing: TileResult[] = [];
  let tiles = 0;
  for (let y = 0; y < height; y += TILE)
    for (let x = 0; x < width; x += TILE) {
      const box = { x, y, w: Math.min(TILE, width - x), h: Math.min(TILE, height - y) };
      const score = parityImage(design, build, box);
      tiles++;
      if (!score.pass)
        failing.push({ ...box, ssim: score.ssim, meanColour: score.meanColour, kind: tileKind(design, build, box) });
    }
  const whole = parityImage(design, build, { x: 0, y: 0, w: width, h: height });
  const visualPass = failing.length === 0 && whole.pass;
  if (differences === undefined) errors.push('no difference list: write each visible difference in the heat map');
  else if (!visualPass && saysNone(differences))
    errors.push(`difference list says none, but ${failing.length} of ${tiles} tiles differ: list each one`);
  return {
    version: 1,
    width,
    height,
    limits,
    tiles,
    failing,
    regions: merge(failing, width, height),
    kinds: Object.fromEntries(ORDER.map((k) => [k, failing.filter((t) => t.kind === k).length])) as Record<
      TileKind,
      number
    >,
    frame: { ssim: whole.ssim, meanColour: whole.meanColour },
    differences: differences ?? [],
    errors,
    pass: visualPass && errors.length === 0,
  };
}

const OUTLINE: Record<TileKind, string> = {
  missing: '#ff2bd6',
  extra: '#2be3ff',
  changed: '#ffd42b',
  background: '#7a7a7a',
};

/** `board | build | diff heat map`, failing regions outlined on all three: magenta missing in the build, cyan extra,
 * yellow changed, grey background only. */
export async function compareSheet(design: Image, build: Image, report: CompareReport, gutter = 20) {
  const { width, height } = design;
  const raw = { width, height, channels: 3 as const };
  const heat = Buffer.alloc(design.pixels.length);
  for (let i = 0; i < heat.length; i += 3) {
    const d = Math.max(...[0, 1, 2].map((c) => Math.abs(design.pixels[i + c]! - build.pixels[i + c]!)));
    heat[i] = Math.min(255, d * 4);
  }
  const boxes = [...report.regions]
    .reverse()
    .map(
      (r) => `<rect x="${r.x + 1}" y="${r.y + 1}" width="${r.w - 2}" height="${r.h - 2}" stroke="${OUTLINE[r.kind]}"/>`,
    )
    .join('');
  const outline = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="none" stroke-width="2">${boxes}</g></svg>`,
  );
  const panels = await Promise.all(
    [design.pixels, build.pixels, heat].map((pixels) =>
      sharp(pixels, { raw })
        .composite([{ input: outline }])
        .png()
        .toBuffer(),
    ),
  );
  return sharp({
    create: { width: width * 3 + gutter * 2, height, channels: 3, background: '#000' },
  })
    .composite(panels.map((input, i) => ({ input, left: i * (width + gutter), top: 0 })))
    .png()
    .toBuffer();
}
