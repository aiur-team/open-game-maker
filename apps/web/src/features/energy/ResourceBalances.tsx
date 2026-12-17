import type { ReactNode } from 'react';
import type { EnergySource } from '@ogm/contracts/browser';
import { GlassPane, GlassProgress } from '../../components/glass';
import { useEnergy, useEnergyAdmin } from './api';
import { amount } from './EnergyAdmin';
import { periodText, resetText } from './resource-format';
import { remainingPercent, resourceReadings, type Resource } from './resource-readings';

/** The two Resources cards every context opens with: % left, the reset and its period; admins also see Gas dollars. */
export function ResourceBalances({ admin = false }: { admin?: boolean }) {
  const { data } = useEnergy();
  // Nothing until the readings arrive: a loading card must not read as an unknown balance.
  if (!data) return null;
  const { sources } = data;
  return (
    <div className="resources-top">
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
    <GlassPane role="region" aria-label={name} className={`resources-card resources-card-${resource}`}>
      <span className="resources-card-name">
        <img src={`/resources/${resource}.svg`} width="28" height="28" alt="" />
        <span>{name}</span>
      </span>
      <span className="resources-card-left">
        <strong>{left === null ? 'Unknown' : `${left}%`}</strong>
        {left !== null && <small>left</small>}
      </span>
      {left !== null && <GlassProgress label={`${name} remaining`} value={left} tone={resource} />}
      <span className="resources-card-reset">
        {binding?.resetsAt && `Resets ${resetText(binding.resetsAt)}`}
        {period && <span>{period}</span>}
        {children}
      </span>
    </GlassPane>
  );
}
