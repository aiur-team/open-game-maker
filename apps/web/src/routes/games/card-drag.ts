import { useEffect, type RefObject } from 'react';

// A drag anywhere on the games list or the opened game's details leans every card with it (ticket 4502, Kevin 12-27:
// "so i can't highlight text on the game select so instead i can drag around to see cards move around"). The card under
// a finger keeps its own lean from tilt.ts. An upward drag stays a scroll: the browser cancels the pointer.
const FULL = 160; // px of drag for the full lean
const LEAN = 10; // degrees, as far as a touched card leans
const LOGO = 8;
const START = 10; // a drag this long on a card never opens it
const CONTROL_START = 24; // a button forgives a little more before the press stops counting

// Fields keep their own drag: placing the caret, selecting what was typed, moving a slider. So do an opened game's
// settings, below its buttons, where a drag selects text.
const OWN_DRAG =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"], .games-spotlight-actions ~ *';

const part = (distance: number) => Math.max(-1, Math.min(1, distance / FULL));

export function watchCardDrag(screen: () => HTMLElement | null): () => void {
  let drag: { id: number; x: number; y: number; far: number; target: Element } | null = null;
  let swallowUntil = 0;
  let leaning: HTMLElement | null = null;
  const stop = new AbortController();
  const listen = <K extends keyof DocumentEventMap>(type: K, run: (event: DocumentEventMap[K]) => void) =>
    document.addEventListener(type, run, { capture: true, signal: stop.signal });

  const settle = () => {
    leaning?.removeAttribute('data-card-drag');
    leaning = null;
  };
  const inside = (target: EventTarget | null): target is Element =>
    target instanceof Element && Boolean(screen()?.contains(target)) && !target.closest(OWN_DRAG);

  listen('pointerdown', (event) => {
    if (!event.isPrimary) return;
    swallowUntil = 0;
    drag =
      event.button === 0 && inside(event.target)
        ? { id: event.pointerId, x: event.clientX, y: event.clientY, far: 0, target: event.target }
        : null;
  });
  listen('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.far = Math.max(drag.far, Math.hypot(dx, dy));
    if (drag.far <= START || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    leaning ??= screen()?.querySelector<HTMLElement>('.games-grid') ?? null;
    if (!leaning) return;
    leaning.style.setProperty('--drag-x', `${(-part(dy) * LEAN).toFixed(2)}deg`);
    leaning.style.setProperty('--drag-y', `${(part(dx) * LEAN).toFixed(2)}deg`);
    leaning.style.setProperty('--drag-logo-x', `${(part(dx) * LOGO).toFixed(2)}px`);
    leaning.style.setProperty('--drag-logo-y', `${(part(dy) * LOGO).toFixed(2)}px`);
    leaning.dataset.cardDrag = event.pointerType === 'mouse' ? 'mouse' : 'touch';
  });
  listen('pointerup', (event) => {
    if (drag?.id !== event.pointerId) return;
    if (drag.far > (drag.target.closest('.game-tile') ? START : CONTROL_START)) swallowUntil = performance.now() + 400;
    drag = null;
    settle();
  });
  listen('pointercancel', (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    settle();
  });
  // `detail` is 0 for a key press, which always counts.
  listen('click', (event) => {
    if (event.detail === 0 || performance.now() >= swallowUntil || !inside(event.target)) return;
    swallowUntil = 0;
    event.preventDefault();
    event.stopPropagation();
  });
  // The browser's own image or link drag would take the pointer away.
  listen('dragstart', (event) => {
    if (inside(event.target)) event.preventDefault();
  });
  return () => {
    stop.abort();
    settle();
  };
}

export function useCardDrag(screen: RefObject<HTMLElement | null>): void {
  useEffect(() => watchCardDrag(() => screen.current), [screen]);
}
