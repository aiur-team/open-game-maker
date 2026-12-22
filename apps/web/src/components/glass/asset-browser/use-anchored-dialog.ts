import { useLayoutEffect, type RefObject } from 'react';

const margin = 8;
const gap = 6;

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
    let button = anchor.getBoundingClientRect();
    const position = () => {
      // The control can go away while its dialog is open; then the dialog keeps to where it was.
      if (anchor.isConnected) button = anchor.getBoundingClientRect();
      const frame = browser?.getBoundingClientRect();
      const width = Math.min(maxWidth, (frame?.width ?? window.innerWidth) - 2 * margin);
      const leftEdge = Math.max(0, frame?.left ?? 0) + margin;
      const rightEdge = Math.min(window.innerWidth, frame?.right ?? window.innerWidth) - margin;
      const topEdge = Math.max(margin, frame?.top ?? 0);
      const bottomEdge = Math.min(window.innerHeight, frame?.bottom ?? window.innerHeight) - margin;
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
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position);
    observer?.observe(dialog);
    window.addEventListener('resize', position);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [content, anchor, maxWidth, align, clear]);
}
