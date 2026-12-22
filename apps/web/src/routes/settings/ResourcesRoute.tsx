import { useSearchParams } from 'react-router';
import { AccountResources } from '../../features/energy/AccountResources';
import { ResourcesScreen } from '../../features/energy/ResourcesScreen';

/** /settings/energy: Resources for all games when opened from game select (#3050), otherwise from Settings (#2158). */
export function ResourcesRoute() {
  const [search] = useSearchParams();
  return search.get('from') === 'games' ? <ResourcesScreen context="games" /> : <AccountResources />;
}
