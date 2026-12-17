import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { useCapability, useRealAccount } from '../../lib/api/capability';
import { useSession } from '../../lib/api/session';
import { type AppRole, realRole } from '../../lib/api/view-as';
import { SettingsGitHub } from './SettingsGitHub';

const ROLE_LABELS: Record<AppRole, string> = { player: 'Player', creator: 'Maker', admin: 'Admin' };

/* The Settings board's account row (Settings.dc.html line 38): it opens the Account screen. */
export function SettingsAccount() {
  const { data: session } = useSession();
  const capability = useCapability();
  const account = useRealAccount();
  if (!session?.user) return null;
  const name = capability.data?.name || session.user.name || session.user.email;
  const role = account.data ? `${ROLE_LABELS[realRole(account.data)]} · ` : '';
  const canConnectGitHub = capability.data?.capability === 'creator' && capability.data.platformRole !== 'qa';
  return (
    <>
      <Link to="/settings/account" className="ogm-glass-row ogm-surface-card settings-row settings-account">
        <span className="settings-account-avatar" aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className="settings-grow">
          {name}
          <small>
            {role}
            {session.user.email}
          </small>
        </span>
        <Icon name="caretRight" />
      </Link>
      {canConnectGitHub && <SettingsGitHub key={session.user.id} />}
    </>
  );
}
