import type { EnergyPreference } from '@ogm/contracts/browser';
import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { GlassBoardButton } from '../../components/glass';
import { FreshSignIn, needsFreshSignIn } from '../../routes/admin/AdminError';
import { SettingsPage } from '../../routes/settings/SettingsPage';
import { useEnergy, useSetPreference } from './api';
import { ResourceGames } from './ResourceGames';
import { MineralsByModel } from './ResourceModels';
import { ResourcesBody } from './ResourcesScreen';

const PREFERENCES: { value: EnergyPreference; label: string }[] = [
  { value: 'save', label: 'Save' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'best', label: 'Best' },
];

/** Settings > Resources (#2158): the Resources body on the settings page, with the account's Build quality after it. */
export function AccountResources() {
  const wide = useApprovedDesktopLayout();
  const energy = useEnergy();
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
      ) : (
        <div className={wide ? 'ogm-board rs-settings rs-desk' : 'ogm-board rs-settings'}>
          <ResourcesBody rows>
            <div className="rs-main">
              <MineralsByModel />
              <ResourceGames wide={wide} />
            </div>
            <BuildQuality value={energy.data.preference} />
          </ResourcesBody>
        </div>
      )}
    </SettingsPage>
  );
}

function BuildQuality({ value }: { value: EnergyPreference }) {
  const setPreference = useSetPreference();
  return (
    <div className="row rs-aside rs-quality">
      <span className="t">Build quality</span>
      <div className="seg" role="group" aria-label="Build quality">
        {PREFERENCES.map((option) => (
          <GlassBoardButton
            key={option.value}
            aria-pressed={value === option.value}
            disabled={setPreference.isPending}
            onClick={() => setPreference.mutate(option.value)}
          >
            {option.label}
          </GlassBoardButton>
        ))}
      </div>
    </div>
  );
}
