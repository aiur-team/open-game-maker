import type { MouseEvent, PointerEvent } from 'react';

// A restrained Apple TV-style tilt (ticket 2161): the card leans toward the touch or the mouse and lifts on a deeper
// shadow; on release it eases back. A touch leans up to 10 degrees, a hovering mouse only 4 (ticket 2282), and the logo
// floats up to 8px toward the pointer over the still cover. A vertical drag stays a scroll (the tile is touch-action
// pan-y, so the browser cancels the pointer and the card settles), and a sideways slide never selects the game.
const TOUCH_TILT = 10;
const MOUSE_TILT = 1.5; // Kevin 12-14: "do less game select card tilting from mouse on desktop" (was 4)
const LOGO_FLOAT = 8;
const SLIDE = 10;

let start: { x: number; y: number; moved: boolean } | null = null;
let swallowUntil = 0;

function lean(tile: HTMLElement, event: PointerEvent<HTMLElement>) {
  if (tile.closest('.is-selected') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = tile.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  const maxTilt = event.pointerType === 'mouse' ? MOUSE_TILT : TOUCH_TILT;
  tile.style.setProperty('--tilt-x', `${((0.5 - y) * 2 * maxTilt).toFixed(2)}deg`);
  tile.style.setProperty('--tilt-y', `${((x - 0.5) * 2 * maxTilt).toFixed(2)}deg`);
  tile.style.setProperty('--logo-x', `${((x - 0.5) * 2 * LOGO_FLOAT).toFixed(2)}px`);
  tile.style.setProperty('--logo-y', `${((y - 0.5) * 2 * LOGO_FLOAT).toFixed(2)}px`);
  tile.classList.add('is-tilting');
}

function settle(tile: HTMLElement) {
  tile.classList.remove('is-tilting');
}

export const tiltHandlers = {
  onPointerDown(event: PointerEvent<HTMLElement>) {
    // A slide's own click (if the browser sends one) always arrives before the next press.
    swallowUntil = 0;
    if (event.pointerType === 'mouse') return;
    start = { x: event.clientX, y: event.clientY, moved: false };
    lean(event.currentTarget, event);
  },
  onPointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse') {
      if (!start) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLIDE) start.moved = true;
    }
    lean(event.currentTarget, event);
  },
  onPointerUp(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'mouse') return;
    if (start?.moved) swallowUntil = performance.now() + 400;
    start = null;
    settle(event.currentTarget);
  },
  onPointerCancel(event: PointerEvent<HTMLElement>) {
    start = null;
    settle(event.currentTarget);
  },
  onPointerLeave(event: PointerEvent<HTMLElement>) {
    settle(event.currentTarget);
  },
  onClickCapture(event: MouseEvent<HTMLElement>) {
    settle(event.currentTarget);
    if (performance.now() < swallowUntil) {
      swallowUntil = 0;
      event.preventDefault();
      event.stopPropagation();
    }
  },
};
