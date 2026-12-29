import type { EnergySource } from '@ogm/contracts/browser';
import { useEnergy } from './api';
import { useResourceDollars } from './resource-dollars';
import { periodText, resetText } from './resource-format';
import {
  BOTH,
  bindingReading,
  combinedReading,
  providerReadings,
  RESOURCE_NAMES,
  resourceReadings,
  type Resource,
} from './resource-readings';
import { RESOURCE_ICONS } from './ResourceRows';

/**
 * The card every context opens with (the board's card, Resources.dc.html:27-40): Minerals and Gas as one meter (#4035),
 * each one's share, reset and period, and what is left at the other paid services. Dollars are for admins only.
 */
export function ResourceBalances() {
  const { data } = useEnergy();
  const dollars = useResourceDollars();
  // Nothing until the readings arrive: a loading card must not read as an unknown balance.
  if (!data) return null;
  // Bundles written before #1217 carry no sources.
  const sources = data.sources ?? [];
  const { minerals, gas, left } = combinedReading(sources);
  return (
    <div className="rs-top">
      <div role="region" aria-label={BOTH} className="pane rs-card">
        <div className="hd">
          <img src={RESOURCE_ICONS.minerals} alt="" />
          <img src={RESOURCE_ICONS.gas} alt="" />
          <span className="h3">{BOTH}</span>
        </div>
        <div className="rs-pct">
          <b>{left === null ? '—' : `${left}%`}</b>
          <span className="sub">left</span>
        </div>
        <div className="bar">
          <b style={{ width: `${left ?? 0}%` }} />
        </div>
        <div className="rs-reset">
          <Share resource="minerals" sources={sources} left={minerals} />
          <Share resource="gas" sources={sources} left={gas} dollars={dollars.gas} />
          {providerReadings(sources).map(({ id, name, left }) => (
            <span key={id}>{line(name, left, id === 'openrouter' ? dollars.openrouter : null)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

const line = (name: string, left: number | null, ...details: (string | null | undefined)[]) =>
  [`${name} ${left === null ? 'unknown' : `${left}%`}`, ...details].filter(Boolean).join(' · ');

function Share({
  resource,
  sources,
  left,
  dollars,
}: {
  resource: Resource;
  sources: EnergySource[];
  left: number | null;
  dollars?: string | null;
}) {
  // The reset and period belong to the reading that sets the figure.
  const binding = bindingReading(resourceReadings(sources, resource), left);
  const reset = binding?.resetsAt ? `resets ${resetText(binding.resetsAt)}` : null;
  return <div>{line(RESOURCE_NAMES[resource], left, reset, binding && periodText(binding), dollars)}</div>;
}
