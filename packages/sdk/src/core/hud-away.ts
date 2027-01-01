import type { HostApi, Viewport } from '@ogm/contracts/game';

import type { GameMode } from './runtime.js';

/**
 * While edited the HUD is never pressed. With no room for it, it is away (#4426); with room, it shows there (#5174).
 */
const RULES = `html[data-gm-mode='edit'] [data-gm-hud], html[data-gm-mode='edit'] [data-gm-hud] * { pointer-events: none !important; }
html[data-gm-mode='edit']:not([data-gm-hud-room]) [data-gm-hud] { visibility: hidden !important; }`;

/** How much of the HUD shows while edited: its top row. ponytail: a fixed height; measure the row if a game's is taller. */
const ROW = 64;
/** The editor's own timing (glass-editor-change.css `--review-fold`). */
const SLIDE = { duration: 460, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };

/** Says on `<html>` which mode the game is in. */
export function markMode(mode: GameMode): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.gmMode = mode;
}

export interface HudWhileEditing {
  setMode(mode: GameMode): void;
  dispose(): void;
}

/**
 * Keeps the game's `data-gm-hud` elements out of the editor's way. In Edit each is moved by as much as the editor's bars
 * reach past the safe area (`viewport.hud`), clipped to the room's top row, and slides there and back at the switch.
 * Only the HUD moves: the game's picture keeps its place.
 */
export function hudWhileEditing(mode: GameMode, viewport?: HostApi['viewport']): HudWhileEditing {
  if (typeof document === 'undefined') return { setMode: () => undefined, dispose: () => undefined };
  const root = document.documentElement;
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = RULES;
  /* A HUD that shows later, or changes its size, is placed again. */
  const resized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => place(false));
  let current = mode;

  const place = (switched: boolean) => {
    const view = viewport?.current();
    const room = current === 'edit' ? view?.hud : undefined;
    root.toggleAttribute('data-gm-hud-room', Boolean(room));
    for (const element of document.querySelectorAll<HTMLElement>('[data-gm-hud]')) {
      resized?.observe(element);
      const from = element.style.translate;
      if (room && view) placeIn(element, room, view);
      else for (const property of ['translate', 'clip-path']) element.style.removeProperty(property);
      if (switched) slide(element, from, element.style.translate);
    }
  };
  const off = viewport?.onChange(() => place(false));
  markMode(mode);
  place(false);
  return {
    setMode(next) {
      current = next;
      markMode(next);
      place(true);
    },
    dispose() {
      off?.();
      resized?.disconnect();
      current = 'play';
      place(false);
      style.remove();
      delete root.dataset.gmMode;
    },
  };
}

function placeIn(element: HTMLElement, room: NonNullable<Viewport['hud']>, view: Viewport) {
  const [x, y] = [Math.max(0, room.left - view.safe.left), Math.max(0, room.top - view.safe.top)];
  const box = element.getBoundingClientRect();
  const [nowX, nowY] = moved(getComputedStyle(element).translate);
  const [left, top] = [box.left - nowX + x, box.top - nowY + y];
  const inset = [
    room.top - top,
    left + box.width - (view.w - room.right),
    top + box.height - (room.top + ROW),
    room.left - left,
  ];
  element.style.translate = `${x}px ${y}px`;
  element.style.clipPath = `inset(${inset.map((edge) => `${Math.max(0, edge)}px`).join(' ')})`;
}

/** The translation a `translate` value gives, in pixels. */
function moved(translate: string): [number, number] {
  const [x = 0, y = 0] = translate.split(' ').map((part) => Number.parseFloat(part) || 0);
  return [x, y];
}

function slide(element: HTMLElement, from: string, to: string) {
  if (from === to || matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  element.animate?.([{ translate: from || '0px 0px' }, { translate: to || '0px 0px' }], SLIDE);
}
