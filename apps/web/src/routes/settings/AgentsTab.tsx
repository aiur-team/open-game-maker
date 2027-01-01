import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { AgentDefaults } from '../../features/energy/AgentDefaults';
import { SettingsAgents } from './SettingsAgents';
import { SettingsExternalAgents } from './SettingsExternalAgents';
import { tabPath } from './tabs';

/** The agents that build for you: who is signed in, how one connects, what works now and how new tasks run. */
export function AgentsTab() {
  return (
    <div className="settings-columns">
      <div>
        <SettingsAgents />
        <SettingsExternalAgents />
      </div>
      <div>
        <Link className="ogm-glass-row settings-row" to="/all/activity" state={{ back: tabPath('agents') }}>
          <span className="settings-icon" aria-hidden="true">
            <Icon name="activity" />
          </span>
          <span className="settings-grow">Working now</span>
          <Icon name="forward" />
        </Link>
        <AgentDefaults />
      </div>
    </div>
  );
}
