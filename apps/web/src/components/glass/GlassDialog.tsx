import type { ReactNode } from 'react';
import { Dialog } from '../Dialog';
import './glass.css';

/**
 * Modal sheet reuses the app's focus trap and focus restoration. `className` and `backdropClassName` only add a
 * screen's layout or hook class (where the sheet sits, an outside-click boundary such as the studio menu's); the look
 * stays the library's. `role` is `alertdialog` for a question that interrupts (a destructive confirm).
 */
export function GlassDialog({
  inert,
  title,
  onClose,
  className,
  backdropClassName,
  role,
  children,
}: {
  inert?: boolean;
  title: ReactNode;
  onClose(): void;
  className?: string;
  backdropClassName?: string;
  role?: 'dialog' | 'alertdialog';
  children?: ReactNode;
}) {
  return (
    <Dialog
      inert={inert}
      title={title}
      onClose={onClose}
      className={['ogm-glass-pane ogm-strong ogm-glass-sheet ogm-dialog', className].filter(Boolean).join(' ')}
      backdropClassName={['ogm-glass-scrim', backdropClassName].filter(Boolean).join(' ')}
      role={role}
    >
      {children}
    </Dialog>
  );
}
