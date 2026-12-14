import type { ReactNode } from 'react';

import { GlassDialog } from '../../../components/glass';

export function VersioningDialog({
  title,
  busy = false,
  error,
  children,
  onClose,
}: {
  title: string;
  busy?: boolean;
  error?: string;
  children: ReactNode;
  onClose(): void;
}) {
  return (
    /* The backdrop class is the studio menu's outside-click boundary: a dialog opened from the menu keeps it open. */
    <GlassDialog
      title={title}
      backdropClassName="versioning-dialog-backdrop"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="versioning-dialog-body">
        {children}
        {error ? (
          <p className="versioning-dialog-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </GlassDialog>
  );
}
