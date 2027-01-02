import { useId, useState } from 'react';

import { GlassField } from '../../components/glass';
import { GlassButton, GlassInput } from '../../components/glass/Glass';
import { SettingsSheet } from '../settings/SettingsSheet';
import { RoleChoice } from './glass-users-parts';
import type { AllowListRole } from './types';

/** An address and a role: whom to let into the app. */
export function InviteDialog({
  busy,
  error,
  onInvite,
  onClose,
}: {
  busy: boolean;
  error?: string;
  onInvite(email: string, role: AllowListRole): Promise<unknown>;
  onClose(): void;
}) {
  const formId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AllowListRole>('player');
  // A failure from an earlier invite is not about this one.
  const [sent, setSent] = useState(false);
  return (
    <SettingsSheet
      title="Invite someone"
      saving={sent && busy}
      onClose={onClose}
      actions={
        <GlassButton tone="go" labelStyle="display" type="submit" form={formId} block disabled={busy}>
          Send invite
        </GlassButton>
      }
    >
      <form
        id={formId}
        className="people-sheet"
        onSubmit={(event) => {
          event.preventDefault();
          setSent(true);
          void onInvite(email.trim(), role)
            .then(onClose)
            .catch(() => {});
        }}
      >
        <GlassField id="invite-email" label="Email">
          <GlassInput
            id="invite-email"
            variant="flat"
            type="email"
            autoFocus
            required
            disabled={busy}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </GlassField>
        <RoleChoice value={role} disabled={busy} onChange={setRole} />
        {sent && error && <p role="alert">{error}</p>}
      </form>
    </SettingsSheet>
  );
}
