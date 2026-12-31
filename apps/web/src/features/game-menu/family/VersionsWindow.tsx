import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import '../../../components/glass/glass-board.css';
import { MenuPanel, MenuShade } from './MenuPanel';
import type { VersionsHead } from './VersionsTool';
import './versions-tool.css';

/**
 * The Versions window (docs/design/ux-canvas/project/Versions.dc.html), over the games list or at its own address. The
 * page behind is inert and holds its scroll. Back, Escape, a controller's Back and a tap beside the window close it, or
 * lead from a step back to the list.
 */
export function VersionsWindow({
  onClose,
  backdrop,
  children,
}: {
  onClose(): void;
  /** At its own address the window stands on the board's plain page. */
  backdrop?: boolean;
  children(onHead: (head: VersionsHead | undefined) => void): ReactNode;
}) {
  const [head, setHead] = useState<VersionsHead>();
  const leave = head?.onBack ?? onClose;
  const back = useRef<HTMLButtonElement>(null);
  // A press that began in the window, such as selecting text, can end beside it.
  const beganBeside = useRef(false);
  const close = useRef(leave);
  close.current = leave;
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
    <>
      {backdrop ? (
        <div className="ogm-board mf-versions-page" aria-hidden="true">
          <div className="glows">
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      ) : null}
      <MenuShade
        label="Versions"
        className="mf mf-shade mf-versions-shade"
        data-gm-overlay-allowed
        data-controller-focus-scope
        onPointerDown={(event) => {
          beganBeside.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          if (beganBeside.current && event.target === event.currentTarget) leave();
        }}
      >
        <MenuPanel
          label="Versions"
          title={head?.title ?? 'Versions'}
          className="mf-versions-window"
          wide
          modal={false}
          material="canvas"
          backRef={back}
          onBack={leave}
        >
          {children(setHead)}
        </MenuPanel>
      </MenuShade>
    </>,
    document.body,
  );
}
