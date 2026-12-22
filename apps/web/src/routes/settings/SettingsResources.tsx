import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { GlassProgress } from '../../components/glass';
import { useEnergy } from '../../features/energy/api';
import { remainingPercent, resourceReadings } from '../../features/energy/resource-readings';
import { useCreatorCapability } from '../../lib/api/capability';

/** The API gives these figures to makers only: nobody else sees the row or asks for them (#3968). */
export function SettingsResources() {
  return useCreatorCapability() ? <ResourcesRow /> : null;
}

/** What is left, each percentage with its bar. Unknown readings are left out rather than zero. */
function ResourcesRow() {
  const { data } = useEnergy();
  const left = (['minerals', 'gas'] as const).flatMap((resource) => {
    const value = remainingPercent(resourceReadings(data?.sources ?? [], resource));
    return value === null ? [] : [{ resource, value }];
  });
  return (
    <Link className="ogm-glass-row settings-row settings-resources" to="/settings/energy" data-part="resources">
      <span className="settings-icon settings-icon-resources">
        <Icon name="energy" />
      </span>
      <span className="settings-grow">
        Resources
        {left.map(({ resource, value }) => {
          const name = resource === 'minerals' ? 'Minerals' : 'Gas';
          return (
            <span className="settings-resource-bar" key={resource}>
              <img src={`/resources/${resource}.svg`} width="16" height="16" alt={name} />
              <GlassProgress as="span" label={`${name} left`} value={value} tone={resource} />
              <span>{value}%</span>
            </span>
          );
        })}
      </span>
    </Link>
  );
}
