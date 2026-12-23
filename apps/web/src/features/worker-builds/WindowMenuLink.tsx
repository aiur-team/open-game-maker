import { useContext, useEffect, useRef } from 'react';
import { GlassReviewMenuLink } from '../../components/glass/GlassReviewThread';
import { LeaveWindow, useWindowMenu } from './window-menu';

/** A task window's Menu: the app's own menu over the chat, and closing it comes back here. A screen without that menu
    keeps the link to every request. */
export function WindowMenuLink({ count, compact }: { count: number; compact?: boolean }) {
  const { available, over } = useWindowMenu();
  const leave = useContext(LeaveWindow);
  const link = useRef<HTMLAnchorElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (over || !opened.current) return;
    opened.current = false;
    // The closing menu puts the focus on its own button first.
    requestAnimationFrame(() => link.current?.focus());
  }, [over]);
  useEffect(
    () => () => {
      if (opened.current) useWindowMenu.setState({ over: undefined });
    },
    [],
  );
  return (
    <GlassReviewMenuLink
      ref={link}
      count={count}
      compact={compact}
      onClick={(event) => {
        if (!available) return;
        event.preventDefault();
        opened.current = true;
        useWindowMenu.setState({ over: { leave } });
      }}
    />
  );
}
