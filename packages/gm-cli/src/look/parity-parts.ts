import { metrics, type Image, type Rect } from './score.js';
import type { AppliedException } from './parity-exceptions.js';

export const PARITY_LIMITS = { pixels: 2, ssim: 0.99, meanColour: 3 } as const;

export type ParityScore = { ssim: number; meanColour: number; pass: boolean };
export type PartResult = {
  expected: Rect;
  actual: Rect | null;
  delta?: Rect;
  image?: ParityScore;
  error?: string;
  pass: boolean;
};
export type ParityFrame = {
  width: number;
  height: number;
  image: ParityScore;
  parts: Record<string, PartResult>;
  pass: boolean;
  sheet?: string;
  sheetHash?: string;
};

/** Evidence for one screen at a specific source revision and build. */
export type ParityReport = {
  version: 1;
  game: string;
  screen: string;
  head: string;
  build: string | null;
  scenario: string | null;
  sourceHash: string;
  targetHash: string;
  assets: Record<string, string>;
  buildVerified: boolean;
  errors: string[];
  frames: ParityFrame[];
  /** Requested viewports (`390x844`) the design source does not define: not compared, never a failure. */
  notDesigned?: string[];
  /** Creator-approved exceptions masked on both sides before scoring, with his quote. */
  exceptions?: AppliedException[];
  pass: boolean;
};

function valid(box: Rect | null | undefined, width: number, height: number): box is Rect {
  return (
    box != null &&
    typeof box === 'object' &&
    [box.x, box.y, box.w, box.h].every(Number.isFinite) &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.w > 0 &&
    box.h > 0 &&
    box.x + box.w <= width &&
    box.y + box.h <= height
  );
}

/** Compare the same pixel region, in CSS pixels, without hiding colour changes in a histogram. */
export function parityImage(a: Image, b: Image, box: Rect) {
  if (a.width !== b.width || a.height !== b.height || !valid(box, a.width, a.height))
    throw new Error('invalid parity image region');
  const x = Math.floor(box.x),
    y = Math.floor(box.y);
  const right = Math.ceil(box.x + box.w),
    bottom = Math.ceil(box.y + box.h);
  const region = { x, y, w: right - x, h: bottom - y };
  let difference = 0;
  for (let row = y; row < bottom; row++)
    for (let col = x; col < right; col++)
      for (let channel = 0; channel < 3; channel++) {
        const i = (row * a.width + col) * 3 + channel;
        difference += Math.abs(a.pixels[i]! - b.pixels[i]!);
      }
  const ssim = metrics(a, b, region).ssim;
  const meanColour = difference / (region.w * region.h * 3);
  return { ssim, meanColour, pass: ssim >= PARITY_LIMITS.ssim && meanColour <= PARITY_LIMITS.meanColour };
}

/** How far a part is off, for the log: a difference that only another machine shows can't be measured here. */
export function howFar({ delta, image, error }: PartResult): string {
  const shift =
    delta && Object.values(delta).some(Boolean) ? [`x ${delta.x} y ${delta.y} w ${delta.w} h ${delta.h}`] : [];
  const look = image ? [`ssim ${image.ssim.toFixed(4)} colour ${image.meanColour.toFixed(2)}`] : [];
  return ` [${[...shift, ...look, ...(error ? [error] : [])].join(' ')}]`;
}

/** Each size that is off its design, with its parts. */
export const offDesign = (frames: ParityFrame[]): string[] =>
  frames
    .filter((frame) => !frame.pass)
    .map(({ width, height, parts, image }) => {
      const names = Object.entries(parts).flatMap(([name, part]) => (part.pass ? [] : [`${name}${howFar(part)}`]));
      return `${width}x${height} ${[...(image.pass ? [] : ['frame']), ...names].join(', ')}`;
    });

/** Match every design part; a missing or malformed game box is a failure. */
export function compareParts(
  design: Record<string, Rect>,
  live: Record<string, Rect>,
  a: Image,
  b: Image,
): Record<string, PartResult> {
  return Object.fromEntries(
    Object.entries(design).map(([name, expected]) => {
      const actual = live[name];
      if (!valid(expected, a.width, a.height) || !actual || !valid(actual, b.width, b.height))
        return [name, { pass: false, error: 'missing or invalid box', expected, actual: actual ?? null }];
      const delta = {
        x: actual.x - expected.x,
        y: actual.y - expected.y,
        w: actual.w - expected.w,
        h: actual.h - expected.h,
      };
      const image = parityImage(a, b, expected);
      return [
        name,
        {
          expected,
          actual,
          delta,
          image,
          pass: Object.values(delta).every((d) => Math.abs(d) <= PARITY_LIMITS.pixels) && image.pass,
        },
      ];
    }),
  );
}

/**
 * The parts one screen of the app compares: every declared one, and the board's own marks that are on the page whole. A
 * board's mark that runs off its page has no picture to compare; what shows of it is declared by its rows.
 */
export function comparableParts(
  design: Record<string, Rect>,
  declared: Record<string, unknown>,
  { width, height }: Pick<Image, 'width' | 'height'>,
): Record<string, Rect> {
  return Object.fromEntries(
    Object.entries(design).filter(([name, box]) => Object.hasOwn(declared, name) || valid(box, width, height)),
  );
}

/** The name a screen's `from` box has among its parts while they are measured. */
export const CORNER = '@from';

/** Where to cut the `from` box out of both pages at one size, and the parts inside it measured from its corner. */
export function cutOuts(design: Record<string, Rect>, live: Record<string, Rect>, page: Rect) {
  const boxes = [design, live].map((parts) => {
    if (!valid(parts[CORNER], page.w, page.h)) throw new Error('the box to measure from is not wholly on the page');
    return parts[CORNER];
  });
  const origins = boxes.map((box) => ({ x: Math.floor(box.x), y: Math.floor(box.y) }));
  const size = (side: 'w' | 'h', axis: 'x' | 'y') =>
    Math.min(
      Math.ceil(Math.max(...boxes.map((box) => box[side]))) + 1,
      ...origins.map((origin) => page[side] - origin[axis]),
    );
  const w = size('w', 'x'),
    h = size('h', 'y');
  return [design, live].map((parts, side) => ({
    crop: { ...origins[side]!, w, h },
    parts: Object.fromEntries(
      Object.entries(parts)
        .filter(([part]) => part !== CORNER)
        .map(([part, box]) => [part, { ...box, x: box.x - origins[side]!.x, y: box.y - origins[side]!.y }]),
    ),
  }));
}

/** Score the entire frame (or, with `only`, that one part of it) and every named design part. An unannotated design cannot pass. */
export function scoreParityFrame(
  design: Record<string, Rect>,
  live: Record<string, Rect>,
  a: Image,
  b: Image,
  only?: string,
): ParityFrame {
  const whole = { x: 0, y: 0, w: a.width, h: a.height };
  const image = parityImage(a, b, only === undefined ? whole : design[only]!);
  const parts = compareParts(design, live, a, b);
  return {
    width: a.width,
    height: a.height,
    image,
    parts,
    pass: image.pass && Object.keys(parts).length > 0 && Object.values(parts).every((part) => part.pass),
  };
}
