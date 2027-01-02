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

/** Holds the asset browser's sheet over everything else, with a way back to the editor. A controller stays on it. */
export function EditorAssetOverlay({
  opener,
  host,
  beside,
  onClose,
  children,
}: {
  opener?: HTMLButtonElement;
  beside?: boolean;
  host: HTMLElement;
  onClose(): void;
  children: ReactNode;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | undefined>(undefined);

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
    // The editor stays interactive while the sheet is open, so focus can leave the portal.
    window.addEventListener('keydown', dismissOnEscape);
    return () => window.removeEventListener('keydown', dismissOnEscape);
  }, [dismissOnEscape]);

  return createPortal(
    <div
      ref={overlayRef}
      className="editor-asset-browser-overlay"
      data-beside={beside || undefined}
      data-editor-asset-overlay
      data-controller-focus-scope
      onKeyDown={dismissOnEscape}
    >
      <GlassOrb
        ref={backRef}
        size="sm"
        className="editor-asset-browser-back"
        aria-label={beside ? 'Close the catalogue' : 'Back to the editor'}
        onClick={dismiss}
      >
        <CatalogueIcon name={beside ? 'close' : 'back'} size={18} />
      </GlassOrb>
      {children}
    </div>,
    host,
  );
}
