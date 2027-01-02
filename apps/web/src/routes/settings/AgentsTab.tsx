import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { NewTasks } from '../../features/energy/NewTasks';
import { useWorkers } from '../../features/worker-builds/useWorkers';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { useActivityGames } from '../activity/useActivityGames';
import kit from '../glass-kit.module.css';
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
        <WorkingNow />
      </div>
      {realRole(account.data) === 'admin' && (
        <div>
          <NewTasks />
        </div>
      )}
    </div>
  );
}

/** The way to Activity, with how many agents it shows at work. */
function WorkingNow() {
  const { games, creatorId } = useActivityGames();
  const working = useWorkers(games, undefined, creatorId).workers.filter((worker) => worker.running).length;
  return (
    <Link
      className="ogm-glass-row settings-row"
      to="/all/activity"
      state={{ back: tabPath('agents') }}
      aria-label={working ? `Working now, ${working} ${working === 1 ? 'agent' : 'agents'}` : undefined}
    >
      <span className="settings-icon" aria-hidden="true">
        <Icon name="activity" />
      </span>
      <span className="settings-grow">Working now</span>
      {working > 0 && <span className={kit.cnt}>{working}</span>}
      <Icon name="forward" />
    </Link>
  );
}
