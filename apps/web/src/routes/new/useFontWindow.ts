import { useEffect, useRef, useState } from 'react';

const PAGE_SIZE = 36;

/** Keep long catalogues responsive while making the rest available as the user scrolls. */
export function useFontWindow(total: number, filter: string) {
  const sentinel = useRef<HTMLSpanElement>(null);
  const [count, setCount] = useState(PAGE_SIZE);
  useEffect(() => setCount(PAGE_SIZE), [filter]);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || count >= total) return;
    if (typeof IntersectionObserver === 'undefined') {
      setCount(total);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setCount((current) => Math.min(current + PAGE_SIZE, total));
      },
      { rootMargin: '200px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [count, total, filter]);
  return { count, sentinel };
}
