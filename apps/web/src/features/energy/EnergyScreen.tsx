import type { EnergyPreference, EnergyView } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassPane, GlassProgress, GlassRow, GlassSegmented } from '../../components/glass';

import { FreshSignIn, needsFreshSignIn } from '../../routes/admin/AdminError';
import { useEnergy, useSetPreference } from './api';
import { periodText, resetText } from './resource-format';
import {
  BOTH,
  bindingReading,
  combinedReading,
  isEstimatedRemaining,
  RESOURCE_NAMES,
  resourceReadings,
  type Resource,
} from './resource-readings';
import './energy.css';

const PREFERENCES: { value: EnergyPreference; label: string }[] = [
  { value: 'save', label: 'Save' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'best', label: 'Best' },
];
const PERIODS: Record<string, string> = { Daily: 'Left today', Weekly: 'Left this week', Monthly: 'Left this month' };

/** What is left to build with, and how hard your agents spend it. Shares only, never dollars (#4035). */
export function EnergyScreen() {
  const energy = useEnergy();
  const view = energy.data;
  if (energy.isPending) return <p role="status">Loading…</p>;
  if (!view) return needsFreshSignIn(energy.error) ? <FreshSignIn /> : <p role="alert">Unavailable</p>;
  const { minerals, gas } = combinedReading(view.sources);
  return (
    <>
      <GlassPane surface="card" role="region" className="budget-left" aria-label={BOTH}>
        <Left resource="minerals" view={view} left={minerals} />
        <Left resource="gas" view={view} left={gas} />
      </GlassPane>
      <div className="settings-group">
        {view.weeklyJobs && <NewGames jobs={view.weeklyJobs} />}
        {view.services.map(({ service, usedPercent }) => (
          <Row
            key={service}
            icon={service === 'voice' ? 'mic' : 'picture'}
            name={service === 'voice' ? 'Voice' : 'Images'}
            value={usedPercent === null ? 'Unknown' : `${Math.round(100 - usedPercent)}% left`}
          />
        ))}
        <BuildQuality value={view.preference} />
      </div>
    </>
  );
}

function Left({ resource, view, left }: { resource: Resource; view: EnergyView; left: number | null }) {
  const name = RESOURCE_NAMES[resource];
  const readings = resourceReadings(view.sources ?? [], resource);
  const reading = bindingReading(readings, left);
  const note = [
    reading && (PERIODS[periodText(reading) ?? ''] ?? 'Left'),
    reading?.resetsAt && `resets ${resetText(reading.resetsAt)}`,
    isEstimatedRemaining(readings, left) && 'estimate',
  ];
  return (
    <div>
      <span className="budget-left-name">
        <img src={`/resources/${resource}.svg`} width="26" height="26" alt="" />
        {name}
        <b>{left === null ? 'Unknown' : `${left}%`}</b>
      </span>
      {left !== null && <GlassProgress label={`${name} left`} tone={resource} value={left} />}
      <small>{note.filter(Boolean).join(' · ')}</small>
    </div>
  );
}

/** Agents read it at the start of a task and choose their effort by it (skills/gm-core, Energy). */
function BuildQuality({ value }: { value: EnergyPreference }) {
  const save = useSetPreference();
  return (
    <GlassRow className="settings-row resource-quality">
      Build quality
      <GlassSegmented
        label="Build quality"
        value={value}
        disabled={save.isPending}
        options={PREFERENCES}
        onValueChange={(next) => save.mutate(next as EnergyPreference)}
      />
    </GlassRow>
  );
}

function NewGames({ jobs }: { jobs: NonNullable<EnergyView['weeklyJobs']> }) {
  const { limit, remaining } = jobs.newGames;
  return (
    <Row icon="plus" name="New games this week" value={limit === null ? 'No limit' : `${remaining} of ${limit} left`} />
  );
}

function Row({ icon, name, value }: { icon: string; name: string; value: string }) {
  return (
    <GlassRow className="settings-row">
      <span className="settings-icon">
        <Icon name={icon} />
      </span>
      <span className="settings-grow">{name}</span>
      <span className="resource-amount">{value}</span>
    </GlassRow>
  );
}
