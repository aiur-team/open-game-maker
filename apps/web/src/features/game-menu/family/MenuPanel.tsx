import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import { GlassOrb, GlassSheet } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import './menu-family.css';

/**
 * The family's panel (ticket 2155). The root is only as big as its rows and is centred; its top edge then stays put, so
 * Sound grows it downward, and every sub-page (`onBack` set) replaces its contents at the same size.
 */
export function MenuPanel({
  label,
  title,
  onBack,
  backRef,
  editorClose,
  closeRef,
  editorLayout,
  className,
  wide,
  bare,
  children,
  ...props
}: {
  label: string;
  title: string;
  onBack?(): void;
  backRef?: Ref<HTMLButtonElement>;
  editorClose?(): void;
  closeRef?: Ref<HTMLButtonElement>;
  editorLayout?: boolean;
  className?: string;
  wide?: boolean;
  /** The child draws its own head (the bug composer). */
  bare?: boolean;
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
    if (!element || editorLayout || sub || element.querySelector('.mf-sound.is-on')) return;
    if (element.offsetHeight > 0) setRootHeight(element.offsetHeight);
  }, [editorLayout, sub, children, viewport, rootHeight]);
  const top = rootHeight ? Math.max(10, Math.round((viewport - rootHeight) / 2)) : undefined;

  return (
    <GlassSheet
      {...props}
      ref={panel}
      className={`mf mf-panel${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-part={sub ? undefined : 'panel'}
      data-studio-menu-boundary
      style={
        {
          '--mf-top': editorLayout || top === undefined ? undefined : `${top}px`,
          height: sub && !editorLayout ? rootHeight : undefined,
        } as React.CSSProperties
      }
    >
      {bare ? (
        children
      ) : (
        <>
          <div className={`mf-head${onBack ? ' is-sub' : ''}${editorClose ? ' is-editor-root' : ''}`}>
            {onBack ? (
              <GlassOrb ref={backRef} size="sm" aria-label="Back" onClick={onBack}>
                <Icon name="caretLeft" />
              </GlassOrb>
            ) : null}
            <h2>{title}</h2>
            {editorClose ? (
              <GlassOrb ref={closeRef} aria-label="Close menu" onClick={editorClose}>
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
