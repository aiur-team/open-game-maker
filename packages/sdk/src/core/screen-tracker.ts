import type { GameInstance } from '@ogm/contracts/game';

import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

/** Every second frame at 60 a second, to leave most of the bridge's message limit to the rest of the game. */
const INTERVAL_MS = 30;

/** Under half a pixel on a 4K screen, so a thing that only trembles is not sent again. */
const round = (value: number) => Math.round(value * 10_000) / 10_000;

function locate<D, S>(instance: GameInstance<D, S>, id: string) {
  let at: { x: number; y: number } | null | undefined;
  try {
    at = instance.worldToScreen?.(id);
  } catch {
    /* The game may be taking the thing away. An error from here would end its frame loop. */
  }
  /* A camera without a size yet divides by zero. */
  return at && Number.isFinite(at.x) && Number.isFinite(at.y)
    ? { id, x: round(at.x), y: round(at.y) }
    : { id, offscreen: true };
}

/** Answers `editor.project` with the spot in the game under a point of the frame, null where there is none. */
export function projectPoint<D, S>(
  instance: GameInstance<D, S>,
  { x, y, prefab }: { x: number; y: number; prefab?: string },
) {
  const position = prefab === undefined ? instance.screenToWorld?.(x, y) : instance.screenToWorld?.(x, y, prefab);
  return { position: position ?? null };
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
        const thing = locate(runtime.instance, id);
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
