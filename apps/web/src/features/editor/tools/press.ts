import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';

import type { PagePoint } from '../canvas-view';

/** What happens while a finger, or the mouse with its button down, moves over the page. */
export type Drag = { move(at: PagePoint): void; end(at: PagePoint): void; cancel(): void };
/** What a press is for. Let go where it was it is a tap, moved it is a drag. */
export type Press = { tap?(): void; drag?(): Drag | undefined };
/** What happens while two fingers are down, by where both are. */
export type Pinch = { move(first: PagePoint, second: PagePoint): void; end(): void };

/** A press that moves this far is a drag. A finger is less steady than a mouse. */
export const DRAG_PX = { mouse: 6, touch: 12 };

const pageOf = (event: PointerEvent): PagePoint => ({ x: event.clientX, y: event.clientY });

/** Follows one press until it is let go or taken away. */
export function followed({ tap, drag }: Press, from: PagePoint, slack: number): Drag {
  let moved = false;
  let going: Drag | undefined;
  return {
    move(at) {
      if (!moved) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < slack) return;
        moved = true;
        going = drag?.();
      }
      going?.move(at);
    },
    end(at) {
      if (moved) going?.end(at);
      else tap?.();
    },
    cancel: () => going?.cancel(),
  };
}

/** Escape, a lost window and a closed editor stop what is going on. */
export function useStopped(going: RefObject<unknown>, stop: () => void): void {
  const latest = useRef(stop);
  latest.current = stop;
  useEffect(() => {
    const now = () => latest.current();
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !going.current) return;
      event.preventDefault();
      event.stopPropagation();
      now();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', now);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', now);
      now();
    };
  }, [going]);
}

/**
 * One finger presses, a second one takes that back and pinches where the tool can. Escape, a lost window and whatever
 * else takes the pointer away put things back as they were. Returns the element's pointer handlers.
 */
export function usePress(begin: (at: PagePoint) => Press, pinch?: (first: PagePoint, second: PagePoint) => Pinch) {
  const fingers = useRef(new Map<number, PagePoint>());
  const going = useRef<{ press: Drag } | { pinch?: Pinch }>(undefined);
  const stop = () => {
    const now = going.current;
    going.current = undefined;
    if (now && 'press' in now) now.press.cancel();
  };
  useStopped(going, stop);
  const taken = (event: PointerEvent) => {
    if (fingers.current.delete(event.pointerId)) stop();
  };
  return {
    onPointerDown(event: PointerEvent) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const at = pageOf(event);
      fingers.current.set(event.pointerId, at);
      const [first, second, third] = fingers.current.values();
      stop();
      if (third) return;
      const slack = DRAG_PX[event.pointerType === 'mouse' ? 'mouse' : 'touch'];
      going.current = first && second ? { pinch: pinch?.(first, second) } : { press: followed(begin(at), at, slack) };
    },
    onPointerMove(event: PointerEvent) {
      if (!fingers.current.has(event.pointerId)) return;
      const at = pageOf(event);
      fingers.current.set(event.pointerId, at);
      const now = going.current;
      if (!now) return;
      if ('press' in now) return now.press.move(at);
      const [first, second] = fingers.current.values();
      if (first && second) now.pinch?.move(first, second);
    },
    onPointerUp(event: PointerEvent) {
      if (!fingers.current.delete(event.pointerId)) return;
      const now = going.current;
      going.current = undefined;
      if (!now) return;
      if ('press' in now) return now.press.end(pageOf(event));
      now.pinch?.end();
      /* The finger that stays goes on by itself. */
      const [rest] = fingers.current.values();
      if (rest && now.pinch) going.current = { press: followed({ drag: begin(rest).drag }, rest, 0) };
    },
    onPointerCancel: taken,
    onLostPointerCapture: taken,
  };
}
