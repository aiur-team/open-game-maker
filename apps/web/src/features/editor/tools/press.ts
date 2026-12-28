import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';

import type { PagePoint } from '../canvas-view';

/** What happens while a finger, or the mouse with its button down, moves over the page. */
export type Drag = { move(at: PagePoint): void; end(at: PagePoint): void; cancel(): void };
/** What a press is for. Let go where it was it is a tap, moved it is a drag. */
export type Press = { tap?(): void; drag?(): Drag | undefined };
/** What happens while two fingers are down, by where both are. */
export type Pinch = { move(first: PagePoint, second: PagePoint): void; end(): void };
/** What presses. A pen is as exact as a mouse, and does what a mouse does. */
export type By = 'finger' | 'mouse';
/** Moves the view: by one press, or by two fingers. */
export type ViewMoves = { press(from: PagePoint): Press; pinch(first: PagePoint, second: PagePoint): Pinch };

/** A press that moves this far is a drag. A finger is less steady than a mouse. */
export const DRAG_PX = { mouse: 6, touch: 12 };

const pageOf = (event: PointerEvent): PagePoint => ({ x: event.clientX, y: event.clientY });
/** Shift and Cmd add to what is selected. Ctrl is Cmd where there is none. */
export type Adds = { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean };
export const addsOf = ({ shiftKey, metaKey, ctrlKey }: Adds): boolean => Boolean(shiftKey || metaKey || ctrlKey);
export const byOf = ({ pointerType }: { pointerType: string }): By => (pointerType === 'touch' ? 'finger' : 'mouse');

/* The fingers on the canvas, whichever of its elements each is on: the surface, the map or a handle. */
const onCanvas = new Set<number>();
const crowds = new Set<() => void>();
/** Whether more than one finger is on the canvas. Then none of them moves a thing. */
export const crowded = (): boolean => onCanvas.size > 1;
if (typeof window !== 'undefined') {
  const down = ({ isPrimary, pointerId, pointerType, target }: globalThis.PointerEvent) => {
    if (pointerType !== 'touch' || !(target instanceof Element) || !target.closest('.ev-canvas, .map-canvas')) return;
    /* A first finger starts over, should the page have lost where an earlier one was let go. */
    if (isPrimary) onCanvas.clear();
    onCanvas.add(pointerId);
    if (crowded()) crowds.forEach((crowd) => crowd());
  };
  const up = ({ pointerId }: globalThis.PointerEvent) => void onCanvas.delete(pointerId);
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
}

/** Calls this when another finger comes to the canvas. */
export function useCrowded(crowd: () => void): void {
  const latest = useRef(crowd);
  latest.current = crowd;
  useEffect(() => {
    const now = () => latest.current();
    crowds.add(now);
    return () => void crowds.delete(now);
  }, []);
}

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
 * One finger presses, a second one takes that back and moves the view, as does the finger that stays and the mouse's
 * middle button. Escape, a lost window and whatever else takes the pointer away put things back as they were. Returns
 * the element's pointer handlers.
 */
export function usePress(begin: (at: PagePoint, by: By, adds: boolean) => Press, view?: ViewMoves) {
  const fingers = useRef(new Map<number, PagePoint>());
  const going = useRef<{ press: Drag } | { pinch?: Pinch }>(undefined);
  const stop = () => {
    const now = going.current;
    going.current = undefined;
    if (now && 'press' in now) now.press.cancel();
  };
  useStopped(going, stop);
  /* One on another element of the canvas is a second finger too. */
  useCrowded(() => {
    if (going.current && 'press' in going.current) stop();
  });
  const taken = (event: PointerEvent) => {
    if (fingers.current.delete(event.pointerId)) stop();
  };
  return {
    onPointerDown(event: PointerEvent) {
      const mouse = event.pointerType === 'mouse';
      const middle = mouse && event.button === 1 ? view : undefined;
      if (mouse && event.button !== 0 && !middle) return;
      /* No scrolling by the middle button. */
      if (middle) event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const at = pageOf(event);
      fingers.current.set(event.pointerId, at);
      const [first, second, third] = fingers.current.values();
      stop();
      if (third) return;
      if (first && second) return void (going.current = { pinch: view?.pinch(first, second) });
      const by = byOf(event);
      if (by === 'finger' && crowded()) return;
      const slack = DRAG_PX[mouse ? 'mouse' : 'touch'];
      going.current = { press: followed(middle ? middle.press(at) : begin(at, by, addsOf(event)), at, slack) };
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
      /* The finger that stays goes on with the view, and with nothing on it. */
      const [rest] = fingers.current.values();
      if (rest && view) going.current = { press: followed({ drag: view.press(rest).drag }, rest, 0) };
    },
    onPointerCancel: taken,
    onLostPointerCapture: taken,
  };
}
