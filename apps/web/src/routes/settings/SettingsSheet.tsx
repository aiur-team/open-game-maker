import type { ReactNode } from 'react';

import { Icon } from '../../components/Icon';
import { GlassDialog, GlassOrb } from '../../components/glass';

/** A window of Settings with its close button beside the title: at the foot of a phone, in the middle elsewhere. */
export function SettingsSheet({
  title,
  lead,
  detail,
  closeOnBackdrop = true,
  onClose,
  children,
}: {
  title: string;
  /** What stands before the title: the avatar of a person. */
  lead?: ReactNode;
  /** The line under the title. */
  detail?: string;
  closeOnBackdrop?: boolean;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <GlassDialog
      className="settings-device-confirm settings-sheet"
      backdropClassName="settings-device-scrim"
      title={title}
      closeOnBackdrop={closeOnBackdrop}
      onClose={onClose}
      renderHeading={(heading, id) => (
        <header>
          {lead}
          <div>
            <h2 id={id}>{heading}</h2>
            {detail && <p>{detail}</p>}
          </div>
          <GlassOrb size="sm" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </GlassOrb>
        </header>
      )}
    >
      {children}
    </GlassDialog>
  );
}
