import { useLayoutEffect, type RefObject } from 'react';

const margin = 8;
const gap = 6;

/** What scrolls the browser along with a header of its own, as the catalogue's page does above the chat bar. */
function pageOf(browser: Element | null) {
  let page = browser?.parentElement;
  while (page && !/auto|scroll/.test(getComputedStyle(page).overflowY)) page = page.parentElement;
  return page;
}

/** Keeps a dialog beside the control that opened it, inside the browser's own frame. */
export function useAnchoredDialog(
  content: RefObject<HTMLElement | null>,
  anchor: HTMLElement,
  {
    maxWidth,
    align = 'end',
    clear = false,
  }: {
    maxWidth: number;
    align?: 'start' | 'end';
    /** Scroll rather than cover the control. */
    clear?: boolean;
  },
) {
  useLayoutEffect(() => {
    const dialog = content.current?.closest<HTMLElement>('.ogm-dialog');
    if (!dialog) return;
    const browser = anchor.closest('.glass-asset-browser');
    const page = pageOf(browser);
    let button = anchor.getBoundingClientRect();
    const position = () => {
      // The control can go away while its dialog is open; then the dialog keeps to where it was.
      if (anchor.isConnected) button = anchor.getBoundingClientRect();
      const frame = browser?.getBoundingClientRect();
      const width = Math.min(maxWidth, (frame?.width ?? window.innerWidth) - 2 * margin);
      const leftEdge = Math.max(0, frame?.left ?? 0) + margin;
      const rightEdge = Math.min(window.innerWidth, frame?.right ?? window.innerWidth) - margin;
      const around = page?.getBoundingClientRect();
      const topEdge = Math.max(margin, frame?.top ?? 0, around?.top ?? 0);
      const bottomEdge = Math.min(window.innerHeight, frame?.bottom ?? Infinity, around?.bottom ?? Infinity) - margin;
      const below = button.bottom + gap;
      const space = bottomEdge - topEdge;
      const room = clear ? Math.min(space, Math.max(bottomEdge - below, button.top - gap - topEdge)) : space;
      dialog.style.maxHeight = `${Math.max(0, room)}px`;
      const height = dialog.offsetHeight;
      const top = below + height <= bottomEdge ? below : button.top - height - gap;
      const left = align === 'end' ? button.right - width : button.left;
      dialog.style.width = `${Math.max(0, width)}px`;
      dialog.style.left = `${Math.max(leftEdge, Math.min(rightEdge - width, left))}px`;
      dialog.style.top = `${Math.max(topEdge, Math.min(bottomEdge - height, top))}px`;
    };
    position();
    // The chat bar can come or go while the dialog is open. The dialog follows a frame later: if it changed its own size
    // while the browser still reports the page's, that would count as an error, which the app reports as a crash.
    const resized = (entries: readonly ResizeObserverEntry[]) => {
      if (entries.some(({ target }) => target === page)) requestAnimationFrame(position);
      else position();
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resized);
    observer?.observe(dialog);
    if (page) observer?.observe(page);
    window.addEventListener('resize', position);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [content, anchor, maxWidth, align, clear]);
}
