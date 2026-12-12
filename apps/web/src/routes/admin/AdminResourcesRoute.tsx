import { useLocation } from 'react-router';

import { EnergyScreen } from '../../features/energy/EnergyScreen';
import { resourcesBack } from '../settings/resources-location';

export function AdminResourcesRoute() {
  const { state } = useLocation();
  return <EnergyScreen context={{ kind: 'admin' }} back={resourcesBack(state, '/admin', /^\/admin(?:\/|$)/u)} />;
}
