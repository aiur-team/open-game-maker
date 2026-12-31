import { useEffect } from 'react';

const HEADERS = '.ogm-pinned-nav:not([aria-hidden], .ogm-pinned-foot), .ogm-catalogue-detail-header';

/** How far content has scrolled under this header, or undefined when the scrolled box is not under it. */
function scrolledUnder(header: Element, box: Element): number | undefined {
  // A page that scrolls behind an open dialog passes nothing under the dialog's own header.
  const dialog = header.closest('[role="dialog"], [aria-modal="true"]');
  if (dialog && dialog !== box && box.contains(dialog)) return undefined;
  if (box.contains(header)) return box.scrollTop;
  const beside = header.parentElement?.contains(box) && !header.contains(box);
  return beside && box.getBoundingClientRect().top < header.getBoundingClientRect().bottom ? box.scrollTop : undefined;
}

/**
 * Tell every pinned header how far its content has scrolled, so its blur can grow down under the whole heading
 * (pinned-nav.css; Kevin, 2026-12-14). At rest nothing is under the heading and the page looks as its board does.
 */
export function usePinnedScroll() {
  useEffect(() => {
    const onScroll = (event: Event) => {
      const box = event.target === document ? document.scrollingElement : event.target;
      if (!(box instanceof Element) || box.scrollHeight <= box.clientHeight) return;
      for (const header of document.querySelectorAll<HTMLElement>(HEADERS)) {
        const scrolled = scrolledUnder(header, box);
        if (scrolled !== undefined)
          header.style.setProperty('--ogm-pinned-scrolled', `${Math.min(48, Math.max(0, Math.round(scrolled)))}px`);
      }
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, []);
}
