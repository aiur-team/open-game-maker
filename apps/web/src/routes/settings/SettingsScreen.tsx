import { Outlet, useLocation } from 'react-router';

import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { Icon } from '../../components/Icon';
import { GlassRow } from '../../components/glass';
import { usePlayerSettings } from '../../features/settings/usePlayerSettings';
import { TextSizeSlider } from '../../features/settings/TextSizeSlider';
import { OnScreenControls } from '../../features/settings/OnScreenControls';
import { LightThemePicker, ThemeSwitch } from '../../features/settings/ThemeControls';
import { isLightTheme, useTheme } from '../../features/settings/theme';

import { AgentDefaults } from '../../features/energy/AgentDefaults';
import { SettingsResources } from './SettingsResources';
import { SettingsAccount } from './SettingsAccount';
import { SettingsActivity } from './SettingsActivity';
import { SettingsDeviceActions } from './SettingsDeviceActions';
import { SettingsDevicesRow } from './SettingsDevices';
import { SettingsPage } from './SettingsPage';

export function SettingsScreen() {
  const location = useLocation();
  const approvedDesktop = useApprovedDesktopLayout();
  const [settings, update] = usePlayerSettings();
  const [theme] = useTheme();

  if (/^\/settings\/(?:energy|devices)\/?$/u.test(location.pathname)) return <Outlet />;

  return (
    <SettingsPage title="Settings" back="/all" alignWithMenu={!approvedDesktop}>
      <div className="settings-column">
        <SettingsAccount />
        <div className="settings-group">
          <TextSizeSlider value={settings.textScale} onChange={(textScale) => update({ textScale })} />
          <OnScreenControls settings={settings} onChange={update} />
          <GlassRow className="settings-row">
            <span className="settings-icon settings-icon-theme">
              <Icon name="sun" />
            </span>
            <span className="settings-grow">Light mode</span>
            <ThemeSwitch theme={theme} />
          </GlassRow>
          {isLightTheme(theme) && (
            <GlassRow className="settings-row">
              <span className="settings-grow">Light palette</span>
              <LightThemePicker theme={theme} />
            </GlassRow>
          )}
        </div>
      </div>
      <div className="settings-column">
        <div className="settings-group">
          <SettingsResources />
          <SettingsDevicesRow />
          <SettingsActivity />
        </div>
        <AgentDefaults />
        <SettingsDeviceActions part="files" />
      </div>
    </SettingsPage>
  );
}
