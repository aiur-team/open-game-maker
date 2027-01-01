import { Icon } from '../../components/Icon';
import { GlassRow } from '../../components/glass';
import { OnScreenControls } from '../../features/settings/OnScreenControls';
import { TextSizeSlider } from '../../features/settings/TextSizeSlider';
import { LightThemePicker, ThemeSwitch } from '../../features/settings/ThemeControls';
import { isLightTheme, useTheme } from '../../features/settings/theme';
import { usePlayerSettings } from '../../features/settings/usePlayerSettings';

/** How the app looks and plays on this device (the Display board). */
export function DisplayTab() {
  const [settings, update] = usePlayerSettings();
  const [theme] = useTheme();
  return (
    <div className="settings-columns">
      <div>
        <section className="settings-section" aria-labelledby="settings-text-size">
          <h2 className="settings-cap" id="settings-text-size">
            Text size
          </h2>
          <TextSizeSlider value={settings.textScale} onChange={(textScale) => update({ textScale })} />
        </section>
        <section className="settings-section" aria-labelledby="settings-colours">
          <h2 className="settings-cap" id="settings-colours">
            Colours
          </h2>
          <div className="settings-group">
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
        </section>
      </div>
      <div>
        <section className="settings-section" aria-labelledby="settings-touch">
          <h2 className="settings-cap" id="settings-touch">
            Playing by touch
          </h2>
          <div className="settings-group">
            <OnScreenControls settings={settings} onChange={update} />
          </div>
        </section>
      </div>
    </div>
  );
}
