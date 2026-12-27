import { DRAG_PX, type By } from '../tools/press';
import type { Point } from './pack';

/** What a press starts: a drag the editor follows, a pan of the map, or a tap, which pans once it moves. */
export type PressResult = 'drag' | 'pan' | 'tap';
/** What the pointers on the map are doing. */
export type Gesture =
  { kind: PressResult; last: Point; slack?: number } | { kind: 'pinch'; distance: number; mid: Point };

/** A mouse's press that moves this far is no tap. A finger's is one for as long as it is no drag either. */
export const tapSlack = (by: By | undefined): number => (by === 'finger' ? DRAG_PX.touch : 6);

export function pinchOf(pointers: ReadonlyMap<number, Point>): Extract<Gesture, { kind: 'pinch' }> | undefined {
  const [a, b] = pointers.values();
  if (!a || !b) return undefined;
  return { kind: 'pinch', distance: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/** The finger that stays after a pinch goes on moving the map. */
export function afterLift(was: Gesture | undefined, pointers: ReadonlyMap<number, Point>): Gesture | undefined {
  const [rest, other] = pointers.values();
  return was?.kind === 'pinch' && rest && !other ? { kind: 'pan', last: rest } : undefined;
}
