import { ContextToken } from '@ogm/contracts/browser';

import { BOX_PX, framePoint, thingAt, thingNear, thingsBetween, type PagePoint } from '../canvas-view';
import type { GameFrameController } from '../frame';
import type { EditorSize } from '../shell';
import type { CanvasThings } from '../tools/placed-things';
import type { Point, PointArea } from './point-store';

export type PointCanvas = {
  stage: HTMLElement;
  size: EditorSize;
  things: CanvasThings;
  canvas: 'level' | 'arena' | 'scene';
};

const isToken = (text: unknown): text is string => ContextToken.safeParse(text).success;
const hundredth = (value: number) => Math.round(value * 100) / 100;
/** A tap this far beside a placed thing's box still means it, for games whose `pick` answers nothing there. */
const BESIDE_PX = 20;

const placed = ({ things, canvas }: PointCanvas, id: string | undefined): Point | undefined => {
  const thing = id === undefined ? undefined : things.thing(id);
  return thing && isToken(thing.id) && isToken(thing.kind)
    ? { canvas, id: thing.id, kind: thing.kind, name: thing.label }
    : undefined;
};

/**
 * What a tap at a page point means: what the game says is there, else a placed thing under or just beside it, else the
 * spot where it met the world. It knows no kind of game. An id from the game that is no token is left out (#4467).
 */
export async function pointAt(on: PointCanvas, frame: GameFrameController | undefined, at: PagePoint) {
  const { stage, size, things } = on;
  const place = framePoint(stage, at) ?? undefined;
  const live = frame && !things.map && place;
  const [target] = live
    ? (await frame.pickAt(place.x, place.y).catch(() => [])).filter(({ kind }) => kind === 'entity')
    : [];
  if (target) {
    const own = placed(on, target.id);
    if (own) return own;
    if (isToken(target.prefab))
      return {
        ...{ canvas: on.canvas, kind: target.prefab, by: 'game' as const },
        ...(isToken(target.id) ? { id: target.id } : {}),
        ...(target.name?.trim() ? { name: target.name.trim() } : {}),
      };
  }
  const near = things.map
    ? things.map.at(at)
    : (thingAt(stage, at, size) ?? thingNear(stage, at, size, BOX_PX[size] / 2 + BESIDE_PX));
  const own = placed(on, near);
  if (own || !place) return own;
  // ponytail: a spot on an open map scene says only where on the screen; its cell can come with "put one here" (#5151).
  const spot = live ? await frame.project(place.x, place.y).catch(() => null) : null;
  return {
    spot: spot && (spot.map(hundredth) as [number, number, number]),
    screen: [hundredth(place.x), hundredth(place.y)] as [number, number],
  };
}

/** The things inside a box drawn between two page points, and the box as 0..1 of the picture. */
export function pointBox(on: PointCanvas, from: PagePoint, to: PagePoint): { points: Point[]; area: PointArea } {
  const { stage, size, things } = on;
  const ids = things.map ? things.map.between(from, to) : thingsBetween(stage, from, to, size);
  const points = ids.flatMap((id) => placed(on, id) ?? []);
  const corner = (page: PagePoint) => framePoint(stage, page) ?? { x: 0, y: 0 };
  const [a, b] = [corner(from), corner(to)];
  const screen = [a.x, a.y, b.x, b.y].map(hundredth) as PointArea['screen'];
  return { points, area: { screen, inside: points.length } };
}
