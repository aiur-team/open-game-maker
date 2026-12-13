import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import type { PlayerSettings } from '@ogm/contracts/browser';

import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { Icon } from '../../components/Icon';
import { GlassMenuItem, GlassRow, GlassSegmented } from '../../components/glass';
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { TextSizeSlider } from '../../features/settings/TextSizeSlider';
import { signOut } from '../../lib/api/auth';

import { SettingsResources } from './SettingsResources';
import { SettingsAccount } from './SettingsAccount';
import { SettingsActivity } from './SettingsActivity';
import { SettingsDevicesRow } from './SettingsDevices';
import { SettingsPage } from './SettingsPage';

export function SettingsScreen() {
  const location = useLocation();
  const approvedDesktop = useApprovedDesktopLayout();
  const [settings, setSettings] = useState(loadSettings);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const update = (patch: Partial<PlayerSettings>) => {
    let latest = settings;
    try {
      if (localStorage.getItem('ogm.settings') !== null) latest = loadSettings();
    } catch {
      // Keep this screen's in-memory settings when storage is unavailable.
    }
    setSettings(saveSettings({ ...latest, ...patch }));
  };

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'ogm.settings' || event.key === null) setSettings(loadSettings());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  if (/^\/settings\/(?:energy|devices)\/?$/u.test(location.pathname)) return <Outlet />;

  return (
    <SettingsPage title="Settings" back="/all" alignWithMenu={!approvedDesktop}>
      <div className="settings-column">
        <SettingsAccount />
        <div className="settings-group">
          <TextSizeSlider value={settings.textScale} onChange={(textScale) => update({ textScale })} />
          <GlassRow className="ogm-surface-card settings-row">
            <span className="settings-grow">Touch buttons</span>
            <GlassSegmented
              label="Touch buttons side"
              value={settings.touchSide ?? 'right'}
              options={[
                {
                  value: 'left',
                  label: <Icon name="touchButtonsLeft" className="settings-touch-side-icon" />,
                  ariaLabel: 'Left',
                },
                {
                  value: 'right',
                  label: <Icon name="touchButtonsRight" className="settings-touch-side-icon" />,
                  ariaLabel: 'Right',
                },
              ]}
              onValueChange={(value) => update({ touchSide: value === 'left' ? 'left' : 'right' })}
            />
          </GlassRow>
        </div>
      </div>
      <div className="settings-column">
        <div className="settings-group">
          <SettingsResources />
          <SettingsDevicesRow />
          <SettingsActivity />
        </div>
        <GlassMenuItem
          className="ogm-surface-card settings-row"
          onClick={() => {
            setSignOutFailed(false);
            signOut().then(
              () => window.location.assign('/'),
              () => setSignOutFailed(true),
            );
          }}
        >
          <span className="settings-icon settings-icon-signout">
            <Icon name="signOut" />
          </span>
          <span className="settings-grow">Sign out</span>
        </GlassMenuItem>
        {signOutFailed && <p role="alert">Could not sign out</p>}
      </div>
    </SettingsPage>
  );
}
