import { TAP_MS, TAP_TRAVEL } from './overlay-style.js';

interface StickPointers {
  /** Whether the stick has an area around it, which other fingers can land on while one steers. */
  zone: boolean;
  /** The finger that steers. */
  steering(): number | undefined;
  now(): number;
  /** A short touch of another finger that stayed put (#3708). */
  tapped(event: PointerEvent): void;
  start(event: PointerEvent, target: HTMLElement): void;
  move(event: PointerEvent): void;
  release(event: PointerEvent): void;
}

/** Sorts the fingers on a stick and its area: one steers, and the tap of any other one is still the game's. */
export function stickPointers({ zone, steering, now, tapped, start, move, release }: StickPointers) {
  const others = new Map<number, { x: number; y: number; at: number }>();
  const strayed = (event: PointerEvent) => {
    const from = others.get(event.pointerId);
    return !from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_TRAVEL;
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId === steering()) return release(event);
    const from = others.get(event.pointerId);
    const tap = event.type === 'pointerup' && from && !strayed(event) && now() - from.at <= TAP_MS;
    others.delete(event.pointerId);
    if (tap) tapped(event);
  };
  const listen = (element: HTMLElement) => {
    element.addEventListener('pointerdown', (event) => {
      const { pointerId, clientX, clientY } = event;
      if (!zone || steering() === undefined) start(event, element);
      else if (pointerId !== steering()) others.set(pointerId, { x: clientX, y: clientY, at: now() });
    });
    element.addEventListener('pointermove', (event) => {
      if (event.pointerId === steering()) move(event);
      else if (strayed(event)) others.delete(event.pointerId);
    });
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
    /* Hiding the controls mid-drag drops the capture without a pointerup; the stick still goes back to rest. */
    if (zone) element.addEventListener('lostpointercapture', up);
  };
  return Object.assign(listen, { clear: () => others.clear() });
}
