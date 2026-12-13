import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
  type Ref,
} from 'react';

import { GlassOrb, GlassSheet } from '../../../components/glass';
import { activateGlassOnEnter } from '../../../components/glass/activation';
import { Icon } from '../../../components/Icon';
import './menu-family.css';

function dialogAttributes(label: string) {
  return { role: 'dialog', 'aria-modal': true, 'aria-label': label } as const;
}

/** A menu with portalled overlays places the dialog boundary on its shade. */
export function MenuShade({ label, ...props }: ComponentPropsWithRef<'div'> & { label: string }) {
  return <div {...props} {...dialogAttributes(label)} />;
}

/**
 * The family's panel (ticket 2155). The root is only as big as its rows and is centred; its top edge then stays put, so
 * Sound grows it downward, and every sub-page (`onBack` set) replaces its contents at the same size.
 */
export function MenuPanel({
  label,
  title,
  onBack,
  onClose,
  backRef,
  className,
  wide,
  fullHeight,
  bare,
  modal = true,
  children,
  ...props
}: {
  label: string;
  title: string;
  onBack?(): void;
  onClose?(): void;
  backRef?: Ref<HTMLButtonElement>;
  className?: string;
  wide?: boolean;
  fullHeight?: boolean;
  /** The child draws its own head (the bug composer). */
  bare?: boolean;
  modal?: boolean;
  children: ReactNode;
  id?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [rootHeight, setRootHeight] = useState<number>();
  const sub = Boolean(onBack) || bare;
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
  const top = rootHeight ? Math.max(10, Math.round((viewport - rootHeight) / 2)) : undefined;

  return (
    <GlassSheet
      {...props}
      {...(modal ? dialogAttributes(label) : {})}
      ref={panel}
      className={`mf mf-panel${wide ? ' is-wide' : ''}${fullHeight ? ' is-full-height' : ''}${className ? ` ${className}` : ''}`}
      data-part={sub ? undefined : 'panel'}
      data-studio-menu-boundary
      style={
        {
          '--mf-top': fullHeight || top === undefined ? undefined : `${top}px`,
          height: sub && !fullHeight ? rootHeight : undefined,
        } as React.CSSProperties
      }
    >
      {bare ? (
        children
      ) : (
        <>
          <div className={`mf-head${onBack ? ' is-sub' : ''}`}>
            {onBack ? (
              <GlassOrb
                ref={backRef}
                size="sm"
                aria-label="Back"
                onClick={onBack}
                onKeyDown={fullHeight ? activateGlassOnEnter : undefined}
              >
                <Icon name="caretLeft" />
              </GlassOrb>
            ) : null}
            <h2>{title}</h2>
            {onClose ? (
              <GlassOrb
                className="mf-head-close"
                size="sm"
                aria-label="Close"
                onClick={onClose}
                onKeyDown={activateGlassOnEnter}
              >
                <Icon name="close" />
              </GlassOrb>
            ) : null}
          </div>
          <div className="mf-body">{children}</div>
        </>
      )}
    </GlassSheet>
  );
}
