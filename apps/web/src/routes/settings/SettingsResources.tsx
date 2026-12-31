import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { GlassProgress } from '../../components/glass';
import { useEnergy } from '../../features/energy/api';
import { combinedReading } from '../../features/energy/resource-readings';
import { useCreatorCapability } from '../../lib/api/capability';

/** The API gives these figures to makers only: nobody else sees the row or asks for them (#3968). */
export function SettingsResources() {
  return useCreatorCapability() ? <ResourcesRow /> : null;
}

/** What is left of Minerals and Gas together, with its bar. An unknown reading is left out rather than zero. */
function ResourcesRow() {
  const { data } = useEnergy();
  const { minerals, gas, left, known } = combinedReading(data?.sources);
  return (
    <Link className="ogm-glass-row settings-row settings-resources" to="/settings/energy" data-part="resources">
      <span className="settings-icon settings-icon-resources">
        <Icon name="resources" />
      </span>
      <span className="settings-grow">
        Resources
        {left !== null && (
          <span className="settings-resource-bar">
            <span>
              {minerals !== null && <img src="/resources/minerals.svg" width="16" height="16" alt="" />}
              {gas !== null && <img src="/resources/gas.svg" width="16" height="16" alt="" />}
            </span>
            <GlassProgress as="span" label={`${known} left`} value={left} tone="combined" />
            <span>{left}%</span>
          </span>
        )}
      </span>
    </Link>
  );
}
