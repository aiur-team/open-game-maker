import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';

import './glass-tabs.css';

export type GlassTab = { to: string; icon: ReactNode; label: string };

/** The pages of one place (Settings): a strip of icon and word on a phone, a rail on the left everywhere else. */
export function GlassTabs({
  label,
  tabs,
  onChoose,
}: {
  label: string;
  tabs: readonly GlassTab[];
  /** At once; the page itself may take a moment to show. */
  onChoose?(to: string): void;
}) {
  const strip = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // With large text the strip scrolls; the open page's tab is never outside it.
  useLayoutEffect(() => {
    const nav = strip.current;
    const open = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && open) nav.scrollLeft = open.offsetLeft - (nav.clientWidth - open.offsetWidth) / 2;
  }, [pathname, tabs]);
  return (
    <nav ref={strip} className="ogm-glass-tabs" aria-label={label}>
      <div>
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} onClick={() => onChoose?.(tab.to)}>
            {tab.icon}
            <span>{tab.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
