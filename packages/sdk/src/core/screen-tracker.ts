import type { Vec3 } from '@ogm/contracts';
import type { GameInstance, GameManifest } from '@ogm/contracts/game';

import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

/** Every second frame at 60 a second: the bridge drops whatever a side sends past 120 messages a second. */
const INTERVAL_MS = 30;

/** Under half a pixel on a 4K screen, so a thing that only trembles is not sent again. */
const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** Where the game says a placed thing or a position is. */
function locate<D, S>(instance: GameInstance<D, S>, what: string | Vec3) {
  let at: { x: number; y: number } | null | undefined;
  try {
    at = instance.worldToScreen?.(what);
  } catch {
    /* The game may be taking the thing away, or know ids only. An error from here would end its frame loop. */
  }
  /* A camera without a size yet divides by zero. */
  return at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: round(at.x), y: round(at.y) } : undefined;
}

/** The corners of the grid cell around a spot, or nothing unless all of them are on screen. */
function outline<D, S>(instance: GameInstance<D, S>, { dimension, grid }: GameManifest, [x, y, z]: Vec3) {
  if (!grid) return undefined;
  const half = grid.size / 2;
  const corners = [];
  for (const [a, b] of [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ] as const) {
    const corner = locate(instance, dimension === '2d' ? [x + a, y + b, z] : [x + a, y, z + b]);
    if (!corner || corner.x < 0 || corner.x > 1 || corner.y < 0 || corner.y > 1) return undefined;
    corners.push(corner);
  }
  return corners;
}

/** Answers `editor.project` with the spot in the game under a point of the frame, null where there is none. */
export function projectPoint<D, S>(
  instance: GameInstance<D, S>,
  manifest: GameManifest,
  { x, y, prefab }: { x: number; y: number; prefab?: string },
) {
  const position = prefab === undefined ? instance.screenToWorld?.(x, y) : instance.screenToWorld?.(x, y, prefab);
  const cell = position ? outline(instance, manifest, position) : undefined;
  return { position: position ?? null, ...(cell ? { outline: cell } : {}) };
}

/**
 * Answers `editor.track` with where each named thing is on screen, then with the ones that moved, came into view or
 * left it, until the next list replaces this one.
 */
export function createScreenTracker(send: SendEnvelope) {
  let stop: (() => void) | undefined;
  return <D, S>(runtime: RuntimeImpl<D, S>, ids: readonly string[]): void => {
    stop?.();
    stop = undefined;
    if (!ids.length) return;
    const sent = new Map<string, string>();
    let nextAt = 0;
    const report = () => {
      const now = performance.now();
      if (now < nextAt) return;
      nextAt = now + INTERVAL_MS;
      const things = [];
      for (const id of ids) {
        const at = locate(runtime.instance, id);
        const thing = at ? { id, ...at } : { id, offscreen: true };
        const key = JSON.stringify(thing);
        if (sent.get(id) === key) continue;
        sent.set(id, key);
        things.push(thing);
      }
      if (things.length) send('editor.screen', { things });
    };
    report();
    stop = runtime.onFrame(report);
  };
}
