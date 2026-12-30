import type { AppScreen } from './app-screens.js';
import { CORNER, comparableParts, cutOuts, scoreParityFrame, type ParityFrame } from './parity-parts.js';
import { image, type Rect } from './score.js';

/** The parts to measure on both pages, with the box they are measured from. */
export function measuredParts(entry: AppScreen) {
  const parts = { ...entry.parts, ...(entry.from && { [CORNER]: entry.from }) };
  if (
    (!entry.picture && !Object.keys(parts).length) ||
    Object.values(parts).some((part) => !part || typeof part.design !== 'string' || typeof part.live !== 'string') ||
    !Array.isArray(entry.viewports) ||
    !entry.viewports.length ||
    entry.viewports.some((size) => typeof size !== 'string' || !/^\d+x\d+$/.test(size))
  )
    throw new Error('app screen needs parts and supported viewports');
  return parts;
}

type Capture = { image: Buffer; parts: Record<string, Rect> };

/** Compare the design and the app at one size: the whole frame, one part of it, or a box that stands elsewhere. */
export async function scoreScreen(
  entry: AppScreen,
  design: Capture,
  app: Capture,
  width: number,
  height: number,
): Promise<ParityFrame> {
  const shown = entry.picture ? design.parts : app.parts;
  const cut = entry.from ? cutOuts(design.parts, shown, { x: 0, y: 0, w: width, h: height }) : undefined;
  const [a, b] = await Promise.all([image(design.image, cut?.[0]!.crop), image(app.image, cut?.[1]!.crop)]);
  const compared = comparableParts(cut?.[0]!.parts ?? design.parts, entry.parts ?? {}, a);
  const frame = scoreParityFrame(compared, cut?.[1]!.parts ?? shown, a, b, entry.only);
  return { ...frame, width, height };
}
