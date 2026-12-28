export function settleGameScroll(cell: HTMLElement): (align?: boolean) => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  let height = cell.offsetHeight;
  let active = true;
  const observer = new ResizeObserver(() => {
    if (cell.offsetHeight === height) return;
    height = cell.offsetHeight;
    scrollToGame(cell);
  });
  const finish = (align = false) => {
    if (!active) return;
    active = false;
    observer.disconnect();
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.removeEventListener(type, stop, true);
    if (align && cell.offsetHeight !== height) scrollToGame(cell);
  };
  const stop = () => finish();
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(type, stop, true);
  observer.observe(cell);
  return finish;
}

export function scrollToGame(cell: HTMLElement) {
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
  // An open landscape rail scrolls on its own, between the top controls and the chat bar.
  const rail = cell.parentElement;
  if (rail && getComputedStyle(rail).position === 'fixed') {
    cell.scrollIntoView({ block: 'nearest', behavior });
    return;
  }
  const rect = cell.getBoundingClientRect();
  // The cell's scroll margin keeps it below the top controls' strip.
  const margin = Number.parseFloat(getComputedStyle(cell).scrollMarginTop) || 0;
  const top = window.scrollY + rect.top - margin;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const bottom = window.scrollY + rect.bottom - window.innerHeight;
  window.scrollTo({
    top: Math.max(0, Math.min(maxScroll, cell.nextElementSibling && top <= maxScroll ? top : bottom)),
    behavior,
  });
}
