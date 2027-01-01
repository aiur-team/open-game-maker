import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { NewTasks } from '../../features/energy/NewTasks';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { ConnectAgent } from './ConnectAgent';
import { SettingsAgents } from './SettingsAgents';
import { tabPath } from './tabs';

/** The agents that build for you: who is signed in, how one connects, what works now and, for an admin, how new tasks run. */
export function AgentsTab() {
  const account = useCapability();
  return (
    <div className="settings-columns">
      <div>
        <SettingsAgents />
        <ConnectAgent />
        <Link className="ogm-glass-row settings-row" to="/all/activity" state={{ back: tabPath('agents') }}>
          <span className="settings-icon" aria-hidden="true">
            <Icon name="activity" />
          </span>
          <span className="settings-grow">Working now</span>
          <Icon name="forward" />
        </Link>
      </div>
      {realRole(account.data) === 'admin' && (
        <div>
          <NewTasks />
        </div>
      )}
    </div>
  );
}
