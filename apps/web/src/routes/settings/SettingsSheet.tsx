import type { ReactNode } from 'react';

import { Icon } from '../../components/Icon';
import { GlassDialog, GlassOrb } from '../../components/glass';

/**
 * A window of Settings with its close button beside the title: at the foot of a phone, in the middle elsewhere. Only the
 * part between the title and the buttons scrolls, so both stay on the screen at every length.
 */
export function SettingsSheet({
  title,
  lead,
  detail,
  closeOnBackdrop = true,
  saving = false,
  onClose,
  actions,
  children,
}: {
  title: string;
  /** What stands before the title: the avatar of a person. */
  lead?: ReactNode;
  /** The line under the title. */
  detail?: string;
  closeOnBackdrop?: boolean;
  /** It stays open until the save is through, so a failure is always seen. */
  saving?: boolean;
  onClose(): void;
  /** The buttons at the foot. One that sends a form of `children` names it with `form`. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const close = () => {
    if (!saving) onClose();
  };
  return (
    <GlassDialog
      className="settings-device-confirm settings-sheet"
      backdropClassName="settings-device-scrim"
      title={title}
      closeOnBackdrop={closeOnBackdrop}
      onClose={close}
      renderHeading={(heading, id) => (
        <header>
          {lead}
          <div>
            <h2 id={id}>{heading}</h2>
            {detail && <p>{detail}</p>}
          </div>
          <GlassOrb size="sm" aria-label="Close" disabled={saving} onClick={close}>
            <Icon name="close" />
          </GlassOrb>
        </header>
      )}
    >
      <div className="settings-sheet-body">{children}</div>
      {actions && <div className="settings-device-actions">{actions}</div>}
    </GlassDialog>
  );
}
