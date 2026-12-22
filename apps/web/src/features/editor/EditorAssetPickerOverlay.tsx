import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { CatalogueIcon, GlassOrb } from '../../components/glass';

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
  browser = false,
  children,
}: {
  opener?: HTMLButtonElement;
  host: HTMLElement;
  onClose(): void;
  /** `EditorAssetBrowser`: a taller sheet of its own over everything else. A controller stays on it. */
  browser?: boolean;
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
    const goBack = () => canReturnFocus(previous) && previous.focus({ preventScroll: true });
    return () => {
      if (!overlay?.contains(document.activeElement)) return;
      goBack();
      // On a phone the sheet hides the editor, which can take the focus once the sheet is gone.
      if (document.activeElement !== previous) queueMicrotask(goBack);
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
      className={browser ? 'editor-asset-browser-overlay' : 'editor-asset-picker-overlay'}
      data-editor-asset-overlay
      data-controller-focus-scope={browser || undefined}
      data-studio-menu-boundary={fromStudioMenu ? 'editor-asset-picker' : undefined}
      onKeyDown={dismissOnEscape}
    >
      <GlassOrb
        ref={backRef}
        className={browser ? 'editor-asset-browser-back' : 'ogm-editor-picker-back'}
        aria-label="Back to the editor"
        onClick={dismiss}
      >
        <CatalogueIcon name="back" size={browser ? 18 : 20} />
      </GlassOrb>
      {browser ? children : <div className="editor-asset-picker">{children}</div>}
    </div>,
    host,
  );
}
