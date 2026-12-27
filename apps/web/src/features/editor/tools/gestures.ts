import { thingAt, thingNear, type PagePoint } from '../canvas-view';
import type { EditorSize } from '../shell';
import type { CanvasThings } from './placed-things';

/** How near its middle a finger takes a thing that is not selected. */
export const REACH_PX = 44;

/* For the iPad comparison only (#4432): drop this commit before the merge. */
function compared(): string | null {
  const loaded = performance.getEntriesByType('navigation')[0]?.name;
  const now = new URLSearchParams(window.location.search).get('finger');
  return now ?? (loaded ? new URL(loaded).searchParams.get('finger') : null);
}

/** Where a finger came down: what is drawn under it, and whether this is the arena. */
type Down = {
  at: PagePoint;
  found: string | undefined;
  stage: HTMLElement | null | undefined;
  size: EditorSize;
  arena: boolean;
};

/** The selected thing whose box holds the point. An open map says where its pieces' boxes are. */
function selectedAt({ map, selection }: CanvasThings, { at, stage, size }: Down): string | undefined {
  if (!stage) return undefined;
  if (!map) return thingAt(stage, at, size, selection);
  const { left, top } = stage.getBoundingClientRect();
  const x = at.x - left - stage.clientLeft;
  const y = at.y - top - stage.clientTop;
  return selection.find((id) => {
    const box = map.box(id) as { left: number; top: number; width: number; height: number } | undefined;
    return box && x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
  });
}

/**
 * The thing a finger's drag moves, or none, which moves the view. It is a selected one. The arena fits on the screen, so
 * there it can also be one near the finger; a level and a map have things, or floor, wherever a finger would look around.
 */
export function fingerTakes(things: CanvasThings, down: Down): string | undefined {
  const { at, found, stage, size, arena } = down;
  const moves = (id: string | undefined) => id !== undefined && things.thing(id)?.moves === true;
  const selected = found !== undefined && things.selection.includes(found) ? found : selectedAt(things, down);
  if (moves(selected)) return selected;
  const variant = compared();
  if (variant === 'view') return undefined;
  const near = arena && stage ? thingNear(stage, at, size, REACH_PX) : undefined;
  if (moves(near)) return near;
  return variant === 'thing' && moves(found) ? found : undefined;
}
