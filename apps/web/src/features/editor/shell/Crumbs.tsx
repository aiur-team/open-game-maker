import { Fragment, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import type { EditorCrumb } from './context';
import { EditorIcon } from './icons';

/**
 * A path too long for its row shows its end, where the creator is, as the asset browser's does (#3880). The row also
 * narrows when a card in hand adds a button beside it.
 */
function useShownEnd(row: RefObject<HTMLElement | null>, path: string) {
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const show = () => {
      element.scrollLeft = 0;
      /* The row's own padding may lie outside it, as on V2SceneSettings. Only a cut-off end moves the path. */
      const here = element.lastElementChild?.getBoundingClientRect().right ?? 0;
      if (here > element.getBoundingClientRect().right) element.scrollLeft = element.scrollWidth;
    };
    show();
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(show);
    resize.observe(element);
    return () => resize.disconnect();
  }, [row, path]);
}

/** The path in a panel's header. `children` is where it ends, when that is more than a word. */
export function Crumbs({ crumbs, children }: { crumbs: readonly EditorCrumb[]; children?: ReactNode }) {
  const path = useRef<HTMLElement>(null);
  useShownEnd(path, crumbs.map(({ label }) => label).join('/'));
  return (
    <nav ref={path} className="ab-crumbs" aria-label="Breadcrumbs">
      {crumbs.map((crumb, index) => {
        const here = index === crumbs.length - 1;
        return (
          <Fragment key={`${index}-${crumb.label}`}>
            {index > 0 ? <EditorIcon className="sep" name="crumb" size={14} stroke={2.4} /> : null}
            {here && children ? (
              children
            ) : (
              <GlassBoardButton
                className="ab-crumb"
                aria-current={here ? 'page' : undefined}
                onClick={here ? undefined : () => crumb.open?.()}
              >
                {crumb.label}
              </GlassBoardButton>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}
