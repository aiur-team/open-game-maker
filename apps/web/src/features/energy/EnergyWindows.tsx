import type { EnergyLevel, EnergyView } from '@ogm/contracts/browser';

import { BOTH, combinedReading, providerReadings } from './resource-readings';

export const LEVEL_LABELS: Record<EnergyLevel, string> = {
  healthy: 'Healthy',
  limited: 'Limited',
  critical: 'Critical',
  unknown: 'Unknown',
};

function Meter({
  label,
  usedPercent,
  note,
  unlimited = false,
}: {
  label: string;
  usedPercent: number | null;
  note?: string;
  unlimited?: boolean;
}) {
  return (
    <li className="energy-meter" data-known={usedPercent !== null}>
      <span>{label}</span>
      <span>
        {unlimited
          ? 'Unlimited'
          : usedPercent === null
            ? 'Unknown'
            : `${Math.round((100 - usedPercent) * 10) / 10}% left`}
      </span>
      <span className="energy-meter-bar" aria-hidden="true">
        <span style={{ width: `${usedPercent === null ? 0 : 100 - usedPercent}%` }} />
      </span>
      {note ? <small className="energy-meter-note">{note}</small> : null}
    </li>
  );
}

const share = (percent: number | null) => (percent === null ? 'unknown' : `${percent}%`);

// Minerals and Gas as one meter, the new games left this week, then what is left at the other paid services.
export function EnergyWindows({ view }: { view: EnergyView }) {
  const both = combinedReading(view.sources);
  const newGames = view.weeklyJobs?.newGames;
  const reset =
    view.weeklyJobs &&
    new Date(view.weeklyJobs.resetsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <ul className="energy-windows" data-level={view.level}>
      <Meter
        label={BOTH}
        usedPercent={both.left === null ? null : 100 - both.left}
        note={`Minerals ${share(both.minerals)} · Gas ${share(both.gas)}`}
      />
      {newGames ? (
        <Meter
          label="New games this week"
          usedPercent={
            newGames.limit === null || newGames.remaining === null
              ? null
              : newGames.limit === 0
                ? 100
                : Math.round(100 * (1 - newGames.remaining / newGames.limit))
          }
          unlimited={newGames.limit === null}
          note={
            newGames.limit === null ? undefined : `${newGames.remaining} of ${newGames.limit} left · resets ${reset}`
          }
        />
      ) : null}
      {providerReadings(view.sources).map(({ id, name, left }) => (
        <Meter key={id} label={name} usedPercent={left === null ? null : 100 - left} />
      ))}
    </ul>
  );
}
