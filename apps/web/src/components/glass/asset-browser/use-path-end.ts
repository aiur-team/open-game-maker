import { useLayoutEffect, type RefObject } from 'react';

/** Shows the end of a path that is wider than its row, also when names or the row's buttons arrive after the path. */
export function usePathEnd(
  nav: RefObject<HTMLElement | null>,
  path: readonly { id: string; label: string }[],
  ...tools: unknown[]
) {
  const shown = [...path.flatMap(({ id, label }) => [id, label]), ...tools.map(Boolean)].join('/');
  useLayoutEffect(() => {
    if (nav.current) nav.current.scrollLeft = nav.current.scrollWidth;
  }, [nav, shown]);
}
