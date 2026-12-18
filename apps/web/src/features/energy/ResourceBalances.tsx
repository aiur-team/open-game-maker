import type { ReactNode } from 'react';
import type { EnergySource } from '@ogm/contracts/browser';
import { useEnergy, useEnergyAdmin } from './api';
import { amount } from './EnergyAdmin';
import { periodText, resetText } from './resource-format';
import { remainingPercent, resourceReadings, type Resource } from './resource-readings';
import { RESOURCE_ICONS } from './ResourceRows';

/** The two cards every context opens with (Resources.dc.html:27-40): % left, the reset and its period. */
export function ResourceBalances({ admin = false }: { admin?: boolean }) {
  const { data } = useEnergy();
  // Nothing until the readings arrive: a loading card must not read as an unknown balance.
  if (!data) return null;
  // Bundles written before #1217 carry no sources (EnergyWindows reads them the same way).
  const sources = data.sources ?? [];
  return (
    <div className="rs-top">
      <Balance resource="minerals" sources={sources} />
      <Balance resource="gas" sources={sources}>
        {admin && <GasDollars />}
      </Balance>
    </div>
  );
}

// Admins only: the fal ledger's dollars left (the board's "$2.00 of $5.00 left").
function GasDollars() {
  const { data } = useEnergyAdmin();
  const fal = data?.resources.find(({ id }) => id === 'fal/ledger');
  if (!fal || fal.left === null || fal.limit === null) return null;
  return <span>{`${amount(fal.left, 'usd')} of ${amount(fal.limit, 'usd')} left`}</span>;
}

function Balance({
  resource,
  sources,
  children,
}: {
  resource: Resource;
  sources: EnergySource[];
  children?: ReactNode;
}) {
  const name = resource === 'minerals' ? 'Minerals' : 'Gas';
  const readings = resourceReadings(sources, resource);
  const left = remainingPercent(readings);
  // The reset and period belong to the reading that sets the figure.
  const binding = readings.find(
    ({ usedPercent, stale, basis }) =>
      left !== null && usedPercent !== null && !stale && basis !== 'unknown' && Math.round(100 - usedPercent) === left,
  );
  const period = binding ? periodText(binding) : null;
  return (
    <div role="region" aria-label={name} className={`pane rs-card ${resource === 'minerals' ? 'min' : 'gas'}`}>
      <div className="hd">
        <img src={RESOURCE_ICONS[resource]} alt="" />
        <span className="h3">{name}</span>
      </div>
      <div className="rs-pct">
        <b>{left === null ? '—' : `${left}%`}</b>
        <span className="sub">left</span>
      </div>
      <div className="bar">
        <b style={{ width: `${left ?? 0}%` }} />
      </div>
      <div className="rs-reset">
        {binding?.resetsAt && `Resets ${resetText(binding.resetsAt)}`}
        {period && <span>{period}</span>}
        {children}
      </div>
    </div>
  );
}
