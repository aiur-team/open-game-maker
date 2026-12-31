import type { ReactNode } from 'react';

import { GlassButton } from '../../components/glass/Glass';
import { GlassDialog } from '../../components/glass/GlassDialog';

/** Every question before an admin change (AdminCosts.dc.html, "Stop Netlify?"): Cancel beside the change itself. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel = 'Confirm',
  busy = false,
  error,
  onConfirm,
  onCancel,
  returnFocus,
  part,
}: {
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  error?: string;
  onConfirm(): void | Promise<void>;
  onCancel(): void;
  returnFocus?(invoker: HTMLElement | null): void;
  part?: string;
}) {
  return (
    <GlassDialog
      role="alertdialog"
      title={title}
      onClose={() => {
        if (!busy) onCancel();
      }}
      returnFocus={returnFocus}
      className="admin-dialog"
      closeOnBackdrop
      backdropClassName="admin-dialog-scrim"
      part={part}
    >
      {children}
      {error ? (
        <p className="admin-dialog-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="admin-dialog-buttons">
        <GlassButton disabled={busy} onClick={onCancel}>
          Cancel
        </GlassButton>
        <GlassButton tone="danger" disabled={busy} onClick={onConfirm}>
          {busy ? 'Saving…' : confirmLabel}
        </GlassButton>
      </div>
    </GlassDialog>
  );
}
