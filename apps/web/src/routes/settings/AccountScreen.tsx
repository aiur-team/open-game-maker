import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../components/Icon';
import {
  GlassInput,
  GlassOrb,
  GlassPane,
  GlassPinnedNav,
  GlassRow,
  GlassSegmented,
  GlassTag,
} from '../../components/glass';
import { useSaveName } from '../../features/account/NameForm';
import { useCapability, useRealAccount } from '../../lib/api/capability';
import { useSession } from '../../lib/api/session';
import { APP_ROLES, type AppRole, realRole, setViewAs, useViewAs } from '../../lib/api/view-as';
import kit from '../glass-kit.module.css';
import { SettingsDeviceActions } from './SettingsDeviceActions';
import { SettingsGitHub } from './SettingsGitHub';
import { SettingsSignIn } from './SettingsSignIn';
import './account.css';

/* Port of docs/design/ux-canvas/project/Account.dc.html (markup lines 15-43). */
const ROLE_LABELS: Record<AppRole, string> = { player: 'Player', creator: 'Game maker', admin: 'Admin' };

export function AccountScreen() {
  const navigate = useNavigate();
  const { data: session } = useSession();
  const capability = useCapability();
  if (!session?.user) return null;
  const name = capability.data?.name || session.user.name || session.user.email;
  const canConnectGitHub = capability.data?.capability === 'creator' && capability.data.platformRole !== 'qa';
  return (
    <div className={`${kit.g} account-screen`}>
      <div className={kit.glows} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <GlassPinnedNav className={`${kit.top} account-top`}>
        <GlassOrb size="sm" aria-label="Back" onClick={() => navigate('/settings')}>
          {/* Account.dc.html line 18: the board's own Back chevron, 18 px with a 2.2 stroke. */}
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </GlassOrb>
        <h1 className={`${kit.h1} account-title`}>Account</h1>
      </GlassPinnedNav>
      <div className="account-body">
        <GlassPane className="account-profile">
          <span className="account-avatar" aria-hidden="true">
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
        </GlassPane>
        <AccountRole userId={session.user.id} />
        <SettingsSignIn key={session.user.id} userId={session.user.id} email={session.user.email}>
          {canConnectGitHub && <SettingsGitHub />}
        </SettingsSignIn>
        <SettingsDeviceActions part="sign-out" />
      </div>
    </div>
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
      <section className="account-sec" aria-labelledby="account-role">
        <h2 className={kit.cap} id="account-role">
          Role
        </h2>
        <GlassRow className="account-tags">
          {roles.map((role) => (
            <GlassTag key={role} className={`account-role-${role}`}>
              {ROLE_LABELS[role]}
            </GlassTag>
          ))}
        </GlassRow>
      </section>
      {roles.length > 1 && (
        <section className="account-sec" aria-labelledby="account-view-as">
          <h2 className={kit.cap} id="account-view-as">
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
