import type { ReactNode } from 'react';
import { Dialog } from '../Dialog';
import './glass.css';
import './glass-voice.css';
import './glass-dialog-fullscreen.css';

/**
 * Modal sheet reuses the app's focus trap and focus restoration. `className` and `backdropClassName` only add a
 * screen's layout or hook class (where the sheet sits, an outside-click boundary such as the studio menu's); the look
 * stays the library's. `role` is `alertdialog` for a question that interrupts (a destructive confirm).
 */
export function GlassDialog({
  inert,
  title,
  onClose,
  returnFocus,
  className,
  backdropClassName,
  gameOverlay,
  closeOnBackdrop,
  placement,
  role,
  renderHeading,
  variant = 'sheet',
  heading,
  inline,
  part,
  theme,
  children,
}: {
  inert?: boolean;
  title: ReactNode;
  onClose(): void;
  returnFocus?(invoker: HTMLElement | null): void;
  className?: string;
  backdropClassName?: string;
  gameOverlay?: boolean;
  closeOnBackdrop?: boolean;
  placement?: 'bottom' | 'fullscreen';
  role?: 'dialog' | 'alertdialog';
  renderHeading?(title: ReactNode, id: string): ReactNode;
  /** `page` fills the screen with a canvas board's living background; its heading and body come from the caller. */
  variant?: 'sheet' | 'page' | 'live-voice';
  heading?(titleId: string): ReactNode;
  inline?: boolean;
  part?: string;
  theme?: 'dark';
  children?: ReactNode;
}) {
  return (
    <Dialog
      inert={inert}
      title={title}
      onClose={onClose}
      returnFocus={returnFocus}
      className={[
        variant === 'page' && 'ogm-board ogm-page-dialog',
        variant === 'live-voice' && 'ogm-voice-dialog',
        variant === 'sheet' && 'ogm-glass-pane ogm-strong ogm-glass-sheet ogm-dialog',
        variant === 'sheet' && placement === 'bottom' && 'ogm-bottom',
        variant === 'sheet' && placement === 'fullscreen' && 'ogm-fullscreen',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      backdropClassName={[
        variant !== 'page' && 'ogm-glass-scrim',
        variant === 'live-voice' && 'ogm-voice-scrim',
        backdropClassName,
      ]
        .filter(Boolean)
        .join(' ')}
      gameOverlay={gameOverlay}
      closeOnBackdrop={closeOnBackdrop}
      role={role}
      renderHeading={renderHeading}
      isolateEvents={variant === 'live-voice'}
      heading={heading}
      inline={inline}
      part={part}
      theme={theme}
    >
      {variant === 'page' ? (
        <div className="glows" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
      ) : null}
      {children}
    </Dialog>
  );
}
