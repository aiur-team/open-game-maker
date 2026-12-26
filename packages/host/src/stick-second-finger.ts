import { TAP_MS, TAP_TRAVEL } from './overlay-style.js';

/** The fingers that land on a stick's area while another one steers: a short one that stays put is a tap (#3708). */
export function secondFingers(now: () => number, tapped: (event: PointerEvent) => void) {
  const down = new Map<number, { x: number; y: number; at: number }>();
  const strayed = (event: PointerEvent) => {
    const start = down.get(event.pointerId);
    return !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_TRAVEL;
  };
  return {
    down({ pointerId, clientX, clientY }: PointerEvent): void {
      down.set(pointerId, { x: clientX, y: clientY, at: now() });
    },
    move(event: PointerEvent): void {
      if (strayed(event)) down.delete(event.pointerId);
    },
    up(event: PointerEvent): void {
      const start = down.get(event.pointerId);
      const tap = event.type === 'pointerup' && start && !strayed(event) && now() - start.at <= TAP_MS;
      down.delete(event.pointerId);
      if (tap) tapped(event);
    },
    clear: () => down.clear(),
  };
}
