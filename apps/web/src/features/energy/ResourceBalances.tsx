import type { ReactNode } from 'react';
import type { EnergySource } from '@ogm/contracts/browser';
import { useEnergy, useEnergyAdmin } from './api';
import { amount } from './EnergyAdmin';
import { periodText, resetText } from './resource-format';
import { bindingReading, remainingPercent, resourceReadings, type Resource } from './resource-readings';
import { Meter, RESOURCE_ICONS } from './ResourceRows';

/**
 * The two balances every context opens with: % left, the reset and its period. Cards (Resources.dc.html:27-40), or the
 * rows of Settings' own board (SettingsModels2158.dc.html:147-150).
 */
export function ResourceBalances({ admin = false, rows = false }: { admin?: boolean; rows?: boolean }) {
  const { data } = useEnergy();
  // Nothing until the readings arrive: a loading balance must not read as an unknown one.
  if (!data) return null;
  // Bundles written before #1217 carry no sources (EnergyWindows reads them the same way).
  const sources = data.sources ?? [];
  if (rows)
    return (
      <div className="rs-top">
        <BalanceRow resource="minerals" sources={sources} />
        <BalanceRow resource="gas" sources={sources} />
      </div>
    );
  return (
    <div className="rs-top">
      <BalanceCard resource="minerals" sources={sources} />
      <BalanceCard resource="gas" sources={sources}>
        {admin && <GasDollars />}
      </BalanceCard>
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

const NAMES = { minerals: 'Minerals', gas: 'Gas' } as const;
const TONES = { minerals: 'min', gas: 'gas' } as const;

function balance(sources: EnergySource[], resource: Resource) {
  const readings = resourceReadings(sources, resource);
  const binding = bindingReading(readings);
  return {
    left: remainingPercent(readings),
    reset: binding?.resetsAt ? `Resets ${resetText(binding.resetsAt)}` : null,
    period: binding ? periodText(binding) : null,
  };
}

function BalanceRow({ resource, sources }: { resource: Resource; sources: EnergySource[] }) {
  const { left, reset, period } = balance(sources, resource);
  return (
    <div role="region" aria-label={NAMES[resource]}>
      <Meter
        label={NAMES[resource]}
        icon={RESOURCE_ICONS[resource]}
        left={left}
        tone={TONES[resource]}
        note={[reset, period].filter(Boolean).join(' · ')}
      />
    </div>
  );
}

function BalanceCard({
  resource,
  sources,
  children,
}: {
  resource: Resource;
  sources: EnergySource[];
  children?: ReactNode;
}) {
  const { left, reset, period } = balance(sources, resource);
  return (
    <div role="region" aria-label={NAMES[resource]} className={`pane rs-card ${TONES[resource]}`}>
      <div className="hd">
        <img src={RESOURCE_ICONS[resource]} alt="" />
        <span className="h3">{NAMES[resource]}</span>
      </div>
      <div className="rs-pct">
        <b>{left === null ? '—' : `${left}%`}</b>
        <span className="sub">left</span>
      </div>
      <div className="bar">
        <b style={{ width: `${left ?? 0}%` }} />
      </div>
      <div className="rs-reset">
        {reset}
        {period && <span>{period}</span>}
        {children}
      </div>
    </div>
  );
}
