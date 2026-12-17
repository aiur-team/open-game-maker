import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { SettingsPage } from '../../routes/settings/SettingsPage';
import { ResourceAdmin } from './ResourceAdmin';
import { ResourceBalances } from './ResourceBalances';
import { ResourceGames } from './ResourceGames';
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
  return (
    <SettingsPage title="Resources" subtitle={scope} back={back}>
      <div className={wide ? 'resources-body resources-wide' : 'resources-body'}>
        <ResourceBalances />
        {context === 'games' ? <ResourceGames wide={wide} /> : <ResourceAdmin wide={wide} />}
      </div>
    </SettingsPage>
  );
}
