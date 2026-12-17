import type { PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassRow, GlassSegmented } from '../../components/glass';
import './on-screen-controls.css';

/* The On-screen and Buttons rows of the GameControls and SettingsControls boards
   (GameControls.dc.html:37-38, SettingsControls.dc.html:53-54). The game board's frame is .rim, so its rows are rim
   cards and its segments carry the glass rim (glass.css:237-243); Settings rows and segments are plain. */
export function OnScreenControls({
  settings,
  onChange,
  material,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  material?: 'card';
}) {
  const hidden = settings.onScreenControls === 'hide';
  return (
    <>
      <GlassRow material={material} className="settings-row on-screen-controls-row row">
        <span className="on-screen-controls-label lbl">On-screen</span>
        <GlassSegmented
          label="On-screen"
          className="seg"
          rim={material === 'card' ? 'glass' : 'line'}
          value={settings.onScreenControls ?? 'auto'}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'show', label: 'Show' },
            { value: 'hide', label: 'Hide' },
          ]}
          onValueChange={(value) => onChange({ onScreenControls: value as 'auto' | 'show' | 'hide' })}
        />
      </GlassRow>
      <GlassRow
        material={material}
        className="settings-row on-screen-controls-row row"
        data-disabled={hidden || undefined}
      >
        <span className="on-screen-controls-label lbl">Buttons</span>
        <GlassSegmented
          label="Touch button side"
          className="seg"
          rim={material === 'card' ? 'glass' : 'line'}
          value={settings.touchSide ?? 'right'}
          disabled={hidden}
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
          onValueChange={(value) => onChange({ touchSide: value === 'left' ? 'left' : 'right' })}
        />
      </GlassRow>
    </>
  );
}
