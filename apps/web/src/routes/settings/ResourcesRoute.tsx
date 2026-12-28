import { Navigate, useSearchParams } from 'react-router';
import { EnergyScreen } from '../../features/energy/EnergyScreen';
import { ResourcesScreen } from '../../features/energy/ResourcesScreen';
import { useCapability } from '../../lib/api/capability';

/** /settings/energy: Resources for all games when opened from game select (#3050), otherwise the account's Energy. */
export function ResourcesRoute() {
  const [search] = useSearchParams();
  const account = useCapability();
  // The API gives these figures to makers only, so anyone else goes back to Settings (#3968).
  if (account.isPending) return null;
  if (account.data && account.data.capability !== 'creator') return <Navigate replace to="/settings" />;
  return search.get('from') === 'games' ? <ResourcesScreen context="games" /> : <EnergyScreen />;
}
