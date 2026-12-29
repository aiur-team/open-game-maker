import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { MenuPanel, MenuShade } from './MenuPanel';
import './versions-tool.css';

/**
 * Versions over the games list, in the editor menu's window (docs/design/ux-canvas/project/Versions.dc.html). The page
 * behind is inert and holds its scroll. Back, Escape, a controller's Back and a tap beside the window close it.
 */
export function VersionsWindow({ onClose, children }: { onClose(): void; children: ReactNode }) {
  const back = useRef<HTMLButtonElement>(null);
  // A press that began in the window, such as selecting text, can end beside it.
  const beganBeside = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  /* A layout effect, so the page is live again before the focus goes back to it. */
  useLayoutEffect(() => {
    const app = document.getElementById('root');
    const page = document.documentElement;
    const overflow = page.style.overflow;
    app?.setAttribute('inert', '');
    page.style.overflow = 'hidden';
    return () => {
      app?.removeAttribute('inert');
      page.style.overflow = overflow;
    };
  }, []);
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
      // A question above the window answers Escape itself, and stays while it is busy.
      const above = [...document.querySelectorAll('[aria-modal="true"]')].some(
        (modal) => !modal.matches('.mf-versions-shade') && !modal.closest('[hidden], [inert]'),
      );
      if (above) return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, []);
  return createPortal(
    <MenuShade
      label="Versions"
      className="mf mf-shade mf-versions-shade"
      data-gm-overlay-allowed
      data-controller-focus-scope
      onPointerDown={(event) => {
        beganBeside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (beganBeside.current && event.target === event.currentTarget) onClose();
      }}
    >
      <MenuPanel
        label="Versions"
        title="Versions"
        className="mf-versions-window"
        wide
        modal={false}
        backRef={back}
        onBack={onClose}
      >
        {children}
      </MenuPanel>
    </MenuShade>,
    document.body,
  );
}
