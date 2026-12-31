import type { EnergyPreference, EnergyView } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassPane, GlassProgress, GlassRow, GlassSegmented } from '../../components/glass';

import { FreshSignIn, needsFreshSignIn } from '../../routes/admin/AdminError';
import { SettingsPage } from '../../routes/settings/SettingsPage';
import { useEnergy, useSetPreference } from './api';
import { useResourceDollars } from './resource-dollars';
import {
  BOTH,
  bindingReading,
  combinedReading,
  isEstimatedRemaining,
  providerReadings,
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

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** What is left to build with: Minerals and Gas together, this week's new games, the paid services and how hard to spend. */
export function EnergyScreen() {
  const energy = useEnergy();
  const setPreference = useSetPreference();
  const dollars = useResourceDollars();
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
            <Balance view={view} gasDollars={dollars.gas} />
            {view.weeklyJobs && (
              <div className="settings-group">
                <NewGames jobs={view.weeklyJobs} />
              </div>
            )}
          </div>
          <div className="settings-column">
            <div className="settings-group">
              {view.services.map(({ service, usedPercent }) => (
                <Service
                  key={service}
                  id={service}
                  name={service === 'voice' ? 'Voice' : 'Images'}
                  icon={service === 'voice' ? 'mic' : 'layers'}
                  left={usedPercent === null ? null : Math.round(100 - usedPercent)}
                />
              ))}
              {providerReadings(view.sources).map(({ id, name, left }) => (
                <Service
                  key={id}
                  id={id}
                  name={name}
                  icon={id === 'openrouter' ? 'agent' : 'mic'}
                  left={left}
                  dollars={id === 'openrouter' ? dollars.openrouter : null}
                />
              ))}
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

function Service({
  id,
  name,
  icon,
  left,
  dollars = null,
}: {
  id: string;
  name: string;
  icon: string;
  left: number | null;
  dollars?: string | null;
}) {
  return (
    <GlassRow className="settings-row">
      <span className={`settings-icon resource-icon-${id}`}>
        <Icon name={icon} />
      </span>
      <span className="settings-grow">
        {name}
        {left !== null && <GlassProgress label={`${name} remaining`} value={left} />}
        {dollars && <small>{dollars}</small>}
      </span>
      <span className="resource-amount">{left === null ? 'Unknown' : `${left}%`}</span>
    </GlassRow>
  );
}

function Balance({ view, gasDollars }: { view: EnergyView; gasDollars: string | null }) {
  const { minerals, gas, left, known } = combinedReading(view.sources);
  return (
    <GlassPane role="region" className="resource-tile" aria-label={BOTH}>
      <span className="resource-tile-name">
        <img src="/resources/minerals.svg" width="28" height="28" alt="" />
        <img src="/resources/gas.svg" width="28" height="28" alt="" />
        {BOTH}
      </span>
      <strong>{left === null ? 'Unknown' : `${left}%`}</strong>
      {left !== null && <GlassProgress label={`${known} remaining`} value={left} tone="combined" />}
      {left !== null && <Share resource="minerals" view={view} left={minerals} />}
      {left !== null && <Share resource="gas" view={view} left={gas} dollars={gasDollars} />}
    </GlassPane>
  );
}

/** One resource's part of the combined figure, with the reset of the reading that sets it. */
function Share({
  resource,
  view,
  left,
  dollars = null,
}: {
  resource: Resource;
  view: EnergyView;
  left: number | null;
  dollars?: string | null;
}) {
  const readings = resourceReadings(view.sources ?? [], resource);
  const resetsAt = bindingReading(readings, left)?.resetsAt;
  const detail = [
    `${RESOURCE_NAMES[resource]} ${left === null ? 'unknown' : `${left}%`}`,
    resetsAt ? `resets ${day(resetsAt)}` : '',
    isEstimatedRemaining(readings, left) ? 'estimate' : '',
    dollars ?? '',
  ];
  return <small>{detail.filter(Boolean).join(' · ')}</small>;
}

function NewGames({ jobs }: { jobs: NonNullable<EnergyView['weeklyJobs']> }) {
  const { limit, remaining } = jobs.newGames;
  return (
    <GlassRow className="settings-row">
      <span className="settings-icon resource-icon-newGames">
        <Icon name="plus" />
      </span>
      <span className="settings-grow">
        New games
        {limit !== null && <small>resets {day(jobs.resetsAt)}</small>}
      </span>
      <span className="resource-amount">{limit === null ? 'Unlimited' : `${remaining} / ${limit}`}</span>
    </GlassRow>
  );
}
