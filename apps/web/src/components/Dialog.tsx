import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { dialogOpener } from './dialog-opener';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** What Tab reaches: a folded part of a dialog keeps its controls, out of reach. */
const focusableIn = (dialog: HTMLElement | null) =>
  [...(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((element) => !element.closest('[inert]'));

// The prototype's `.modal` + `.sheet-card` pattern (prototypes/studio-v0): a full-screen overlay holding one card, above
// the studio chrome, that closes on Escape and keeps focus inside until it unmounts. Colours and shape come from the
// caller's classes so each surface keeps its own look.
export function Dialog({
  inert,
  title,
  className,
  backdropClassName,
  gameOverlay,
  renderHeading,
  onClose,
  returnFocus,
  heading,
  inline,
  part,
  theme,
  children,
  closeOnBackdrop = false,
  role = 'dialog',
  isolateEvents = false,
}: {
  inert?: boolean;
  title: ReactNode;
  renderHeading?(title: ReactNode, id: string): ReactNode;
  className: string;
  backdropClassName: string;
  gameOverlay?: boolean;
  onClose(): void;
  returnFocus?(invoker: HTMLElement | null): void;
  /** Custom dialog heading. Put the provided id on its title for the accessible name. */
  heading?(titleId: string): ReactNode;
  /** Keep a dialog inside its overlay host's stacking context. */
  inline?: boolean;
  part?: string;
  /** `dark` for a dialog whose board is dark in every theme: tokens.css and glass-tokens.css give it their dark values. */
  theme?: 'dark';
  children?: ReactNode;
  closeOnBackdrop?: boolean;
  /** `alertdialog` for a question that interrupts (a destructive confirm). */
  role?: 'dialog' | 'alertdialog';
  /** Keep portalled pointer events from reaching the screen underneath. */
  isolateEvents?: boolean;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const invokerRef = useRef<HTMLElement | null>(dialogOpener());
  const returnFocusRef = useRef(returnFocus);

  useEffect(() => {
    const dialog = dialogRef.current;
    // A closing dialog can restore focus between this dialog's render and its mount effect.
    const invoker = invokerRef.current?.isConnected
      ? invokerRef.current
      : (document.activeElement as HTMLElement | null);
    // A field with `autoFocus` has the focus already.
    if (!dialog?.contains(document.activeElement)) (focusableIn(dialog)[0] ?? dialog)?.focus();
    return () => {
      if (returnFocusRef.current) returnFocusRef.current(invoker);
      else invoker?.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (gameOverlay && event.key === 'Enter') {
      // Keep native confirmation in the dialog before the window's spatial navigation handles Enter.
      event.stopPropagation();
      return;
    }
    // A child dialog can be portalled outside this one while its events still bubble through React.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      // Portals bubble through React: Escape must not also close whatever opened this dialog.
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    event.stopPropagation();
    const focusable = focusableIn(dialogRef.current);
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current?.focus();
      return;
    }
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === dialogRef.current ||
        !dialogRef.current?.contains(document.activeElement))
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last ||
        document.activeElement === dialogRef.current ||
        !dialogRef.current?.contains(document.activeElement))
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  const content = (
    <div
      className={backdropClassName}
      data-gm-overlay-allowed={gameOverlay || inline ? '' : undefined}
      onPointerDown={(event) => {
        if (inline && event.target === event.currentTarget) event.preventDefault();
        if (isolateEvents) event.stopPropagation();
      }}
      onMouseDown={(event) => {
        if (!closeOnBackdrop && event.target === event.currentTarget) event.preventDefault();
      }}
      onClick={
        closeOnBackdrop || isolateEvents
          ? (event) => {
              if (isolateEvents) event.stopPropagation();
              if (closeOnBackdrop && event.target === event.currentTarget) onClose();
            }
          : undefined
      }
    >
      <section
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-modal="true"
        inert={inert}
        className={className}
        data-part={part}
        data-ogm-theme={theme}
        role={role}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {renderHeading ? renderHeading(title, titleId) : heading ? heading(titleId) : <h2 id={titleId}>{title}</h2>}
        {children}
      </section>
    </div>
  );
  return inline ? content : createPortal(content, document.body);
}
