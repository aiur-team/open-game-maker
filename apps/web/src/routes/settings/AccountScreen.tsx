import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassInput, GlassOrb, GlassRow, GlassSegmented, GlassTag } from '../../components/glass';
import { useSaveName } from '../../features/account/NameForm';
import { useCapability, useRealAccount } from '../../lib/api/capability';
import { useSession } from '../../lib/api/session';
import { APP_ROLES, type AppRole, realRole, setViewAs, useViewAs } from '../../lib/api/view-as';
import { SettingsDeviceActions } from './SettingsDeviceActions';
import { SettingsDevices } from './SettingsDevices';
import { SettingsGitHub } from './SettingsGitHub';
import { SettingsSignIn } from './SettingsSignIn';
import './account.css';

/* The Account board of the OGM Settings canvas: who you are, how you sign in, GitHub, your devices and Sign out. */
const ROLE_LABELS: Record<AppRole, string> = { player: 'Player', creator: 'Maker', admin: 'Admin' };

/** The colour each role has in the People list. */
const AVATAR: Record<AppRole, string> = { player: 'player', creator: 'maker', admin: 'admin' };

export function AccountScreen() {
  const { data: session } = useSession();
  const capability = useCapability();
  const real = useRealAccount();
  if (!session?.user) return null;
  const name = capability.data?.name || session.user.name || session.user.email;
  const canConnectGitHub = capability.data?.capability === 'creator' && capability.data.platformRole !== 'qa';
  return (
    <div className="account-screen settings-columns">
      <div>
        <GlassRow className="account-profile">
          <span
            className="account-avatar ogm-user-avatar"
            data-role={real.data && AVATAR[realRole(real.data)]}
            aria-hidden="true"
          >
            {name.charAt(0).toUpperCase()}
          </span>
          <div className="account-grow">
            {capability.data ? (
              <NameField key={capability.data.name} initialName={capability.data.name} />
            ) : (
              <div className="account-h3">{name}</div>
            )}
            <div className="account-sub">{session.user.email}</div>
          </div>
          {real.data && <GlassTag>{ROLE_LABELS[realRole(real.data)]}</GlassTag>}
        </GlassRow>
        <AccountRole userId={session.user.id} />
        <SettingsSignIn key={session.user.id} userId={session.user.id} email={session.user.email} />
      </div>
      <div>
        {canConnectGitHub && <SettingsGitHub />}
        <SettingsDevices />
        <SettingsDeviceActions part="sign-out" />
      </div>
    </div>
  );
}

/* "View the app as" for anyone above Player: a client-side lens that never changes the real role. */
function AccountRole({ userId }: { userId: string }) {
  const account = useRealAccount();
  const viewAs = useViewAs(userId);
  if (!account.data) return null;
  const real = realRole(account.data);
  const roles = APP_ROLES.slice(0, APP_ROLES.indexOf(real) + 1);
  if (roles.length === 1) return null;
  return (
    <section className="account-sec" aria-labelledby="account-view-as">
      <h2 className="settings-cap" id="account-view-as">
        View the app as
      </h2>
      <GlassSegmented
        label="View as"
        rim="glass"
        value={viewAs ?? real}
        options={roles.map((role) => ({ value: role, label: ROLE_LABELS[role] }))}
        onValueChange={(value) => setViewAs(userId, value === real ? null : (value as AppRole))}
      />
    </section>
  );
}

/* The name reads as the board's heading and is edited in place; Save appears only once it has changed. */
function NameField({ initialName }: { initialName: string }) {
  const [name, setName] = useState(initialName);
  const { save, pending, error } = useSaveName();
  return (
    <>
      <form
        className="account-name"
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
