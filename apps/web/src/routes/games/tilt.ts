import type { MouseEvent, PointerEvent } from 'react';

// A restrained Apple TV-style tilt (ticket 2161): the card leans up to 10 degrees per axis on touch and
// 4 degrees total with a mouse. It lifts on a deeper shadow and eases back on release. A vertical drag
// stays a scroll (touch-action: pan-y cancels the pointer) and a sideways slide never selects the game.
const MAX_TILT = 10;
const MOUSE_TILT = 4;
const SLIDE = 10;

let start: { x: number; y: number; moved: boolean } | null = null;
let swallowUntil = 0;

function lean(tile: HTMLElement, event: PointerEvent<HTMLElement>) {
  if (tile.closest('.is-selected') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = tile.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  const offsetX = (x - 0.5) * 2;
  const offsetY = (y - 0.5) * 2;
  // Cap the combined mouse tilt and logo travel even at the corners.
  const offsetScale = Math.max(1, Math.hypot(offsetX, offsetY));
  const max = event.pointerType === 'mouse' ? MOUSE_TILT / offsetScale : MAX_TILT;
  tile.style.setProperty('--tilt-x', `${-offsetY * max}deg`);
  tile.style.setProperty('--tilt-y', `${offsetX * max}deg`);
  tile.style.setProperty('--tilt-px', String(offsetX / offsetScale));
  tile.style.setProperty('--tilt-py', String(offsetY / offsetScale));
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
