import { useSearchParams } from 'react-router';
import { EnergyScreen } from '../../features/energy/EnergyScreen';
import { ResourcesScreen } from '../../features/energy/ResourcesScreen';

/** /settings/energy: Resources for all games when opened from game select (#3050), otherwise the account's Energy. */
export function ResourcesRoute() {
  const [search] = useSearchParams();
  return search.get('from') === 'games' ? <ResourcesScreen context="games" /> : <EnergyScreen />;
}
