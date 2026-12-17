import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { GlassInput, GlassOrb, GlassRow, GlassSegmented, GlassTag } from '../../components/glass';
import { useSaveName } from '../../features/account/NameForm';
import { useCapability, useRealAccount } from '../../lib/api/capability';
import { useSession } from '../../lib/api/session';
import { APP_ROLES, type AppRole, realRole, setViewAs, useViewAs } from '../../lib/api/view-as';
import { SettingsGitHub } from './SettingsGitHub';
import { SettingsSignIn } from './SettingsSignIn';

const ROLE_LABELS: Record<AppRole, string> = { player: 'Player', creator: 'Maker', admin: 'Admin' };

export function SettingsAccount() {
  const { data: session } = useSession();
  const capability = useCapability();
  if (!session?.user) return null;
  const name = capability.data?.name || session.user.name || session.user.email;
  const canConnectGitHub = capability.data?.capability === 'creator' && capability.data.platformRole !== 'qa';
  return (
    <>
      <GlassRow className="ogm-surface-card settings-row settings-account">
        <span className="settings-account-avatar" aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className="settings-grow">
          {capability.data ? <NameField key={capability.data.name} initialName={capability.data.name} /> : name}
          <small>{session.user.email}</small>
        </span>
      </GlassRow>
      {canConnectGitHub && <SettingsGitHub key={session.user.id} />}
      <AccountRole userId={session.user.id} />
      <SettingsSignIn key={session.user.id} userId={session.user.id} email={session.user.email} />
    </>
  );
}

/* Role, and "View the app as" for anyone above Player: a client-side lens that never changes the real role. */
function AccountRole({ userId }: { userId: string }) {
  const account = useRealAccount();
  const viewAs = useViewAs(userId);
  if (!account.data) return null;
  const real = realRole(account.data);
  const roles = APP_ROLES.slice(0, APP_ROLES.indexOf(real) + 1);
  return (
    <>
      <section className="settings-section" aria-labelledby="settings-role">
        <h2 className="settings-cap" id="settings-role">
          Role
        </h2>
        <GlassRow className="ogm-surface-card settings-row settings-tags">
          {roles.map((role) => (
            <GlassTag key={role} className={`settings-role-${role}`}>
              {ROLE_LABELS[role]}
            </GlassTag>
          ))}
        </GlassRow>
      </section>
      {roles.length > 1 && (
        <section className="settings-section" aria-labelledby="settings-view-as">
          <h2 className="settings-cap" id="settings-view-as">
            View the app as
          </h2>
          <GlassSegmented
            label="View as"
            value={viewAs ?? real}
            options={roles.map((role) => ({ value: role, label: ROLE_LABELS[role] }))}
            onValueChange={(value) => setViewAs(userId, value === real ? null : (value as AppRole))}
          />
        </section>
      )}
    </>
  );
}

/* The name is edited where it is shown; Save appears only once it has changed, inside the row. */
function NameField({ initialName }: { initialName: string }) {
  const [name, setName] = useState(initialName);
  const { save, pending, error } = useSaveName();
  return (
    <>
      <form
        className="settings-name"
        onSubmit={(event) => {
          event.preventDefault();
          void save(name);
        }}
      >
        <GlassInput
          variant="flat"
          aria-label="Name"
          autoComplete="name"
          required
          maxLength={40}
          readOnly={pending}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {name !== initialName && (
          <GlassOrb size="sm" type="submit" aria-label="Save name" disabled={pending || !name.trim()}>
            <Icon name="check" />
          </GlassOrb>
        )}
      </form>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
