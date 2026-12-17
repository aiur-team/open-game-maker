import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { SettingsPage } from '../../routes/settings/SettingsPage';
import { useEnergy } from './api';
import { ResourceAdmin } from './ResourceAdmin';
import { ResourceBalances } from './ResourceBalances';
import { ResourceGames } from './ResourceGames';
import { periodText } from './resource-format';
import { remainingPercent, resourceReadings } from './resource-readings';
import { MineralsUsed } from './ResourceRows';
import './resources.css';

export type ResourcesContext = 'games' | 'admin';

const CONTEXTS = {
  games: { scope: 'All games', back: '/all' },
  admin: { scope: 'Admin · all players', back: '/admin' },
} as const;

/** Resources opened from game select or from admin (#3050): the shared cards, then that context's breakdown. */
export function ResourcesScreen({ context }: { context: ResourcesContext }) {
  const wide = useApprovedDesktopLayout();
  const { scope, back } = CONTEXTS[context];
  const { data } = useEnergy();
  // Row shares are of this week's recorded use, so scale them by the weekly window only.
  const weekly = resourceReadings(data?.sources ?? [], 'minerals').filter((source) => periodText(source) === 'Weekly');
  const left = remainingPercent(weekly);
  return (
    <SettingsPage title="Resources" subtitle={scope} back={back}>
      <MineralsUsed.Provider value={left === null ? null : 100 - left}>
        <div className={wide ? 'resources-body resources-wide' : 'resources-body'}>
          <ResourceBalances admin={context === 'admin'} />
          {context === 'games' ? <ResourceGames wide={wide} /> : <ResourceAdmin wide={wide} />}
        </div>
      </MineralsUsed.Provider>
    </SettingsPage>
  );
}
