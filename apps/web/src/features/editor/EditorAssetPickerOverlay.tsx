import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { GlassOrb } from '../../components/glass';

export function EditorAssetPickerOverlay({
  opener,
  onClose,
  children,
}: {
  opener?: HTMLButtonElement;
  onClose(): void;
  children: ReactNode;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const active = document.activeElement;
    const previous = opener ?? (active instanceof HTMLElement ? active : undefined);
    backRef.current?.focus({ preventScroll: true });
    return () => {
      if (overlay?.contains(document.activeElement)) previous?.focus({ preventScroll: true });
    };
  }, [opener]);

  return createPortal(
    <div
      ref={overlayRef}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <GlassOrb ref={backRef} className="ogm-editor-picker-back" aria-label="Back to the editor" onClick={onClose}>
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
    document.body,
  );
}
