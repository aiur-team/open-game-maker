import { useEffect, useRef, useState } from 'react';

const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

function stopObserving(element: Element): void {
  waiting.delete(element);
  observer?.unobserve(element);
  if (!waiting.size) {
    observer?.disconnect();
    observer = undefined;
  }
}

/** Load a row's font once it approaches the viewport, sharing one observer across the list. */
export function useVisibleFont() {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const activate = waiting.get(entry.target);
          if (!activate) continue;
          stopObserving(entry.target);
          activate();
        }
      },
      { rootMargin: '200px' },
    );
    waiting.set(element, () => setVisible(true));
    observer.observe(element);
    return () => stopObserving(element);
  }, []);
  return { ref, visible };
}
