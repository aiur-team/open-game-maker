import type { ReactNode } from 'react';

import { GlassButton } from '../../components/glass/Glass';
import { GlassDialog } from '../../components/glass/GlassDialog';

export function ConfirmDialog({
  title,
  children,
  confirmLabel = 'Confirm',
  busy = false,
  error,
  onConfirm,
  onCancel,
  returnFocus,
}: {
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  error?: string;
  onConfirm(): void | Promise<void>;
  onCancel(): void;
  returnFocus?(invoker: HTMLElement | null): void;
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
      backdropClassName="admin-dialog-backdrop"
    >
      <div>{children}</div>
      {error ? (
        <p className="admin-dialog-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="admin-dialog-actions">
        <GlassButton size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </GlassButton>
        <GlassButton tone="danger" size="lg" disabled={busy} onClick={onConfirm}>
          {busy ? 'Saving…' : confirmLabel}
        </GlassButton>
      </div>
    </GlassDialog>
  );
}
