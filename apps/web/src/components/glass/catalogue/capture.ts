/** Expose a settled frame only when the page is explicitly opened for capture. */
export function installCapture(draw: (seconds: number) => Promise<void>): (() => void) | undefined {
  if (!new URLSearchParams(window.location.search).has('capture')) return undefined;
  const target = window as typeof window & { __frame?: (seconds: number) => Promise<void> };
  const previous = target.__frame;
  target.__frame = draw;
  return () => {
    if (target.__frame === draw) target.__frame = previous;
  };
}
