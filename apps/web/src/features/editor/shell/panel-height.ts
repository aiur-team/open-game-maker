import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

/** A tap may move this far. */
const TAP = 8;
/** As far as the chat sheet's own swipe, and quick enough not to be a drag to another height. */
const SWIPE = 48;
const SWIPE_MS = 250;
/** What scrolls in a panel. A finger there never moves the panel. */
const LIST = '.scr, .asset-browser-results';

/**
 * The line at the top of a panel at the bottom of the screen, and the head beside it, set the panel's height. Let go
 * lower than the head needs, or swiped down, the panel folds. It keeps its height until then.
 */
export function usePanelHeight({
  folded = false,
  onFold,
  onOpen,
}: {
  folded?: boolean;
  onFold(): void;
  /** A folded panel opens with a swipe up. */
  onOpen?(): void;
}) {
  const [height, setHeight] = useState<number>();
  /** A second finger changes nothing. */
  const dragging = useRef(false);
  if (folded && height !== undefined) setHeight(undefined);

  const onPointerDown = (down: ReactPointerEvent) => {
    const { currentTarget: panel, pointerId } = down;
    const from = down.target as Element;
    /* Its line and head, not its bare ground. What React nests in the panel can stand elsewhere on the page. */
    if (
      down.button ||
      dragging.current ||
      from === panel ||
      !panel.contains(from) ||
      from.closest(`${LIST}, input, textarea, select`)
    )
      return;
    const { height: before } = panel.getBoundingClientRect();
    const smallest = before - (panel.querySelector(LIST)?.getBoundingClientRect().height ?? 0);
    let isDrag = false;

    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const by = event.clientY - down.clientY;
      if (!isDrag) {
        const across = Math.abs(event.clientX - down.clientX);
        if (Math.max(across, Math.abs(by)) < TAP) return;
        /* Sideways the chips scroll. */
        if (across >= Math.abs(by)) return stop();
        isDrag = true;
      }
      if (!folded) setHeight(Math.max(smallest, before - by));
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      move(event);
      stop();
      if (!isDrag) return;
      /* The button the drag began on moved along, so it would be clicked. */
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener('click', swallow, true);
      setTimeout(() => {
        window.removeEventListener('click', swallow, true);
        /* Pulled past its room, it keeps what it got: it doesn't jump up when the tools above it fold. */
        const { height: got } = panel.getBoundingClientRect();
        setHeight((now) => now && Math.min(now, got));
      });
      const by = event.clientY - down.clientY;
      if (folded) {
        if (by <= -SWIPE) onOpen?.();
      } else if (before - by < smallest || (by >= SWIPE && event.timeStamp - down.timeStamp < SWIPE_MS)) onFold();
    };
    const stop = () => {
      dragging.current = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', stop);
    };
    dragging.current = true;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', stop);
  };

  return {
    onPointerDown,
    ...(height === undefined || folded
      ? {}
      : { 'data-height': 'set', style: { '--panel-height': `${height}px` } as CSSProperties }),
  };
}
