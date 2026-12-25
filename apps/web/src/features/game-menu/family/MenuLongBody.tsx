import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { GlassOrb, GlassPinnedFoot } from '../../../components/glass';
import { Icon } from '../../../components/Icon';

/** Room above the panel that is worth growing into; with less, the button turns the page at once. */
const ROOM_TO_GROW = 100;

/**
 * A menu page that can be longer than the screen (Kevin on the credits, #3833). It opens with the panel's top edge in
 * place. A soft band at the bottom shows that the list goes on, and the button on it opens the panel to the full height,
 * then turns the list a page at a time, so somebody with a controller reads to the end as well.
 */
export function MenuLongBody({ moreLabel, children }: { moreLabel: string; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(false);

  const measure = () => {
    const list = body.current;
    if (!list) return;
    const goesOn = list.scrollHeight - list.scrollTop - list.clientHeight > 1;
    // At the end the button goes away: whoever pressed it goes on from Back.
    if (!goesOn && foot.current?.contains(document.activeElement))
      list.parentElement?.querySelector('button')?.focus({ preventScroll: true });
    setMore(goesOn);
  };
  // Every time: the list can arrive after the page has opened, and turning the phone changes how much of it fits.
  useLayoutEffect(() => {
    measure();
    if (!body.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(body.current);
    return () => observer.disconnect();
  });

  const showMore = () => {
    const list = body.current;
    const panel = list?.parentElement;
    if (!list || !panel || !foot.current) return;
    if (open || panel.getBoundingClientRect().top < ROOM_TO_GROW)
      list.scrollBy({ top: list.clientHeight - 2 * foot.current.offsetHeight, behavior: 'smooth' });
    setOpen(true);
  };

  return (
    <>
      <div ref={body} className={`mf-body is-long${open ? ' is-open' : ''}`} onScroll={measure}>
        {children}
      </div>
      <GlassPinnedFoot ref={foot} className={more ? 'mf-foot' : 'mf-foot is-end'} inert={!more}>
        <GlassOrb size="sm" aria-label={moreLabel} onClick={showMore}>
          <Icon name="caretDown" />
        </GlassOrb>
      </GlassPinnedFoot>
    </>
  );
}
