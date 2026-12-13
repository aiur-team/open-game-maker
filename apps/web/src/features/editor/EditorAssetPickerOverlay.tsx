import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { GlassOrb } from '../../components/glass';

function canReturnFocus(target: HTMLElement | undefined): target is HTMLElement {
  return (
    target?.isConnected === true &&
    !target.matches(':disabled') &&
    !target.closest('[hidden], [inert], details:not([open])') &&
    target.checkVisibility?.({ visibilityProperty: true }) !== false
  );
}

export function useCloseWhenAssetSlotUnavailable(opener: HTMLButtonElement | undefined, onClose: () => void) {
  useLayoutEffect(() => {
    if (!opener) return;
    const closeIfSlotUnavailable = () => {
      if (!canReturnFocus(opener)) onClose();
    };
    const observer = new MutationObserver(closeIfSlotUnavailable);
    for (let node: HTMLElement | null = opener; node; node = node.parentElement) {
      observer.observe(node, { childList: true, attributeFilter: ['hidden', 'inert', 'disabled', 'open'] });
    }
    closeIfSlotUnavailable();
    return () => observer.disconnect();
  }, [opener, onClose]);
}

export function EditorAssetPickerOverlay({
  opener,
  host,
  onClose,
  children,
}: {
  opener?: HTMLButtonElement;
  host: HTMLElement;
  onClose(): void;
  children: ReactNode;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | undefined>(undefined);
  const fromStudioMenu = Boolean(opener?.closest('.studio-menu-control'));

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const active = document.activeElement;
    const previous = opener ?? (active instanceof HTMLElement ? active : undefined);
    returnFocus.current = previous;
    backRef.current?.focus({ preventScroll: true });
    return () => {
      if (overlay?.contains(document.activeElement) && canReturnFocus(previous))
        previous.focus({ preventScroll: true });
    };
  }, [opener]);

  const dismiss = useCallback(() => {
    const target = returnFocus.current;
    if (canReturnFocus(target)) target.focus({ preventScroll: true });
    onClose();
  }, [onClose]);

  const dismissOnEscape = useCallback(
    (event: KeyboardEvent | ReactKeyEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    },
    [dismiss],
  );

  useEffect(() => {
    // The editor stays interactive while the picker is open, so focus can leave the portal.
    window.addEventListener('keydown', dismissOnEscape);
    // Escape from the invoking menu dismisses its picker before changing the menu page.
    const menu = opener?.closest<HTMLElement>('.game-menu-shade');
    menu?.addEventListener('keydown', dismissOnEscape);
    return () => {
      window.removeEventListener('keydown', dismissOnEscape);
      menu?.removeEventListener('keydown', dismissOnEscape);
    };
  }, [dismissOnEscape, opener]);

  return createPortal(
    <div
      ref={overlayRef}
      className="editor-asset-picker-overlay"
      data-editor-asset-overlay
      data-studio-menu-boundary={fromStudioMenu ? 'editor-asset-picker' : undefined}
      onKeyDown={dismissOnEscape}
    >
      <GlassOrb ref={backRef} className="ogm-editor-picker-back" aria-label="Back to the editor" onClick={dismiss}>
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </GlassOrb>
      <div className="editor-asset-picker">{children}</div>
    </div>,
    host,
  );
}
