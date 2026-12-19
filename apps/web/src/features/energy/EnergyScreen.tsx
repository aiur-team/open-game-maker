import type { EnergyPreference, EnergyView } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassPane, GlassProgress, GlassRow, GlassSegmented } from '../../components/glass';

import { FreshSignIn, needsFreshSignIn } from '../../routes/admin/AdminError';
import { SettingsPage } from '../../routes/settings/SettingsPage';
import { useEnergy, useSetPreference } from './api';
import { isEstimatedRemaining, remainingPercent, resourceReadings, type Resource } from './resource-readings';
import './energy.css';

const PREFERENCES: { value: EnergyPreference; label: string }[] = [
  { value: 'save', label: 'Save' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'best', label: 'Best' },
];

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** What is left to build with: the two balances, this week's jobs, the paid services and how hard to spend. */
export function EnergyScreen() {
  const energy = useEnergy();
  const setPreference = useSetPreference();
  const view = energy.data;

  return (
    <SettingsPage title="Resources" back="/settings" alignWithMenu>
      {energy.isPending ? (
        <p>Loading…</p>
      ) : energy.isError ? (
        needsFreshSignIn(energy.error) ? (
          <FreshSignIn />
        ) : (
          <p role="alert">Unavailable</p>
        )
      ) : view ? (
        <>
          <div className="settings-column">
            <div className="resource-tiles">
              <Balance resource="minerals" view={view} />
              <Balance resource="gas" view={view} />
            </div>
            {view.weeklyJobs && (
              <div className="settings-group">
                <Jobs label="New games" icon="plus" jobs={view.weeklyJobs} kind="newGames" />
                <Jobs label="Edits" icon="edit" jobs={view.weeklyJobs} kind="edits" />
              </div>
            )}
          </div>
          <div className="settings-column">
            <div className="settings-group">
              {view.services.map(({ service, usedPercent }) => {
                const name = service === 'voice' ? 'Voice' : 'Images';
                const left = usedPercent === null ? null : Math.round(100 - usedPercent);
                return (
                  <GlassRow className="settings-row" key={service}>
                    <span className={`settings-icon resource-icon-${service}`}>
                      <Icon name={service === 'voice' ? 'mic' : 'layers'} />
                    </span>
                    <span className="settings-grow">
                      {name}
                      {left !== null && <GlassProgress label={`${name} remaining`} value={left} />}
                    </span>
                    <span className="resource-amount">{left === null ? 'Unknown' : `${left}%`}</span>
                  </GlassRow>
                );
              })}
            </div>
            <GlassRow className="settings-row resource-quality">
              Build quality
              <GlassSegmented
                label="Build quality"
                value={view.preference}
                disabled={setPreference.isPending}
                options={PREFERENCES}
                onValueChange={(value) => setPreference.mutate(value as EnergyPreference)}
              />
            </GlassRow>
          </div>
        </>
      ) : null}
    </SettingsPage>
  );
}

function Balance({ resource, view }: { resource: Resource; view: EnergyView }) {
  const name = resource === 'minerals' ? 'Minerals' : 'Gas';
  const readings = resourceReadings(view.sources ?? [], resource);
  const left = remainingPercent(readings);
  // The reset belongs to the reading that sets the figure.
  const resets = readings.find((source) => left !== null && Math.round(100 - (source.usedPercent ?? 0)) === left);
  const detail = [
    resets?.resetsAt ? `resets ${day(resets.resetsAt)}` : '',
    isEstimatedRemaining(readings, left) ? 'estimate' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <GlassPane role="region" className="resource-tile" aria-label={name}>
      <span className="resource-tile-name">
        <img src={`/resources/${resource}.svg`} width="28" height="28" alt="" />
        {name}
      </span>
      <strong>{left === null ? 'Unknown' : `${left}%`}</strong>
      {left !== null && <GlassProgress label={`${name} remaining`} value={left} tone={resource} />}
      {detail && <small>{detail}</small>}
    </GlassPane>
  );
}

function Jobs({
  label,
  icon,
  jobs,
  kind,
}: {
  label: string;
  icon: string;
  jobs: NonNullable<EnergyView['weeklyJobs']>;
  kind: 'newGames' | 'edits';
}) {
  const { limit, remaining } = jobs[kind];
  return (
    <GlassRow className="settings-row">
      <span className={`settings-icon resource-icon-${kind}`}>
        <Icon name={icon} />
      </span>
      <span className="settings-grow">
        {label}
        {limit !== null && <small>resets {day(jobs.resetsAt)}</small>}
      </span>
      <span className="resource-amount">{limit === null ? 'Unlimited' : `${remaining} / ${limit}`}</span>
    </GlassRow>
  );
}
