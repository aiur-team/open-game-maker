import { Outlet, useLocation } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassRow } from '../../components/glass';
import { usePlayerSettings } from '../../features/settings/usePlayerSettings';
import { TextSizeSlider } from '../../features/settings/TextSizeSlider';
import { OnScreenControls } from '../../features/settings/OnScreenControls';
import { LightThemePicker, ThemeSwitch } from '../../features/settings/ThemeControls';
import { isLightTheme, useTheme } from '../../features/settings/theme';

import { AgentDefaults } from '../../features/energy/AgentDefaults';
import { SettingsResources } from './SettingsResources';
import { SettingsAgentsRow } from './SettingsAgents';
import { SettingsAccount } from './SettingsAccount';
import { SettingsDevicesRow } from './SettingsDevices';
import { SettingsExternalAgents } from './SettingsExternalAgents';
import { SettingsPage } from './SettingsPage';

export function SettingsScreen() {
  const location = useLocation();
  const [settings, update] = usePlayerSettings();
  const [theme] = useTheme();

  if (/^\/settings\/(?:energy|devices|agents)\/?$/u.test(location.pathname)) return <Outlet />;

  return (
    <SettingsPage title="Settings" back="/all" alignWithMenu>
      <div className="settings-column">
        <SettingsAccount />
        <div className="settings-group">
          <TextSizeSlider value={settings.textScale} onChange={(textScale) => update({ textScale })} />
          <GlassRow className="settings-row">
            <span className="settings-icon settings-icon-theme">
              <Icon name="lightMode" />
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
        <div className="settings-group">
          <OnScreenControls settings={settings} onChange={update} />
        </div>
      </div>
      <div className="settings-column">
        <div className="settings-group">
          <SettingsResources />
          <SettingsDevicesRow />
          <SettingsAgentsRow />
          <SettingsExternalAgents />
        </div>
        <AgentDefaults />
      </div>
    </SettingsPage>
  );
}
