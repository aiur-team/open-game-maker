import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type Ref,
} from 'react';

import { GlassOrb, GlassPinnedNav, GlassSheet } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { MenuLongBody } from './MenuLongBody';
import './menu-family.css';
import './menu-pinned-nav.css';

function dialogAttributes(label: string) {
  return { role: 'dialog', 'aria-modal': true, 'aria-label': label } as const;
}

/** A menu with portalled overlays places the dialog boundary on its shade, which keeps Tab inside. */
export function MenuShade({ label, hidden, ...props }: ComponentPropsWithoutRef<'div'> & { label: string }) {
  const shade = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = shade.current;
    if (!container || hidden) return;
    const trapTab = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const elements = [
        ...container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => !element.closest('[hidden], [inert]') && element.getClientRects().length > 0);
      const first = elements[0];
      const last = elements.at(-1);
      if (!first || !last) return;
      const active = document.activeElement;
      if (!container.contains(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    container.addEventListener('keydown', trapTab);
    return () => container.removeEventListener('keydown', trapTab);
  }, [hidden]);
  return <div {...props} ref={shade} hidden={hidden} {...dialogAttributes(label)} />;
}

/**
 * The family's panel (ticket 2155). The root is only as big as its rows and is centred; its top edge then stays put, so
 * Sound and every sub-page (`onBack` set) grow it downward until all their rows show (ticket 3745). The space above it
 * gives way only to a list that would not fit below, and a sub-page is never smaller than the root. With `moreLabel` it
 * gives way only once the player asks for more (`MenuLongBody`).
 */
export function MenuPanel({
  label,
  title,
  onBack,
  backRef,
  className,
  wide,
  bare,
  modal = true,
  material,
  moreLabel,
  children,
  ...props
}: {
  label: string;
  title: string;
  onBack?(): void;
  backRef?: Ref<HTMLButtonElement>;
  className?: string;
  wide?: boolean;
  /** The child draws its own head (the bug composer). */
  bare?: boolean;
  modal?: boolean;
  /** Back as the UX canvas draws it, for a page that is ported from its board. */
  material?: 'canvas';
  /** Names the button that opens a page longer than the screen. */
  moreLabel?: string;
  children: ReactNode;
  id?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [rootHeight, setRootHeight] = useState<number>();
  const sub = Boolean(onBack) || bare;
  const [scrolled, setScrolled] = useState(false);
  const [viewport, setViewport] = useState(() => window.innerHeight);
  useEffect(() => {
    const resize = () => setViewport(window.innerHeight);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useLayoutEffect(() => {
    const element = panel.current;
    // With Sound open the panel may be clamped to the screen, so only the closed root says where its top belongs.
    if (!element || sub || element.querySelector('.mf-sound.is-on')) return;
    if (element.offsetHeight > 0) setRootHeight(element.offsetHeight);
  }, [sub, children, viewport, rootHeight]);
  // Another kind of page brings a new list, which starts at its top.
  useLayoutEffect(() => setScrolled(false), [bare, moreLabel]);
  const top = rootHeight ? Math.max(10, Math.round((viewport - rootHeight) / 2)) : undefined;
  const place = top ? ({ '--mf-top': `${top}px` } as React.CSSProperties) : undefined;

  return (
    <>
      <div className="mf-lead" aria-hidden style={place} />
      <GlassSheet
        {...props}
        {...(modal ? dialogAttributes(label) : {})}
        ref={panel}
        className={`mf mf-panel${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
        data-part={sub ? undefined : 'panel'}
        data-studio-menu-boundary
        style={{ ...place, minHeight: sub ? rootHeight : undefined }}
      >
        {bare ? (
          children
        ) : (
          <>
            <GlassPinnedNav className={`mf-head${onBack ? ' is-sub' : ''}${scrolled ? ' is-scrolled' : ''}`}>
              {onBack ? (
                <GlassOrb ref={backRef} size="sm" material={material} aria-label="Back" onClick={onBack}>
                  {material ? <Icon name="back" size={18} /> : <Icon name="caretLeft" />}
                </GlassOrb>
              ) : null}
              <h2>{title}</h2>
            </GlassPinnedNav>
            {moreLabel ? (
              <MenuLongBody moreLabel={moreLabel}>{children}</MenuLongBody>
            ) : (
              <div className="mf-body" onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}>
                {children}
              </div>
            )}
          </>
        )}
      </GlassSheet>
    </>
  );
}
