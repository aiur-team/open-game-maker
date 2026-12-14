import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { useEnergy } from '../../features/energy/api';
import { remainingPercent, resourceReadings } from '../../features/energy/resource-readings';

/** The Resources row: what is left, in one line. Unknown readings are left out rather than shown as zero. */
export function SettingsResources() {
  const { data } = useEnergy();
  const left = (['minerals', 'gas'] as const).flatMap((resource) => {
    const value = remainingPercent(resourceReadings(data?.sources ?? [], resource));
    return value === null ? [] : [`${value}% ${resource}`];
  });
  return (
    <Link className="ogm-glass-row ogm-surface-card settings-row" to="/settings/energy">
      <span className="settings-icon settings-icon-resources">
        <Icon name="energy" />
      </span>
      <span className="settings-grow">
        Resources
        {left.length > 0 && <small>{left.join(' · ')}</small>}
      </span>
      <Icon name="caretRight" />
    </Link>
  );
}
