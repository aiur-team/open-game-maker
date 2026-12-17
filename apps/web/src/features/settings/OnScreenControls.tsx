import type { PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassRow, GlassSegmented } from '../../components/glass';
import './on-screen-controls.css';

/* The On-screen and Buttons rows of the GameControls and SettingsControls boards
   (GameControls.dc.html:37-38, SettingsControls.dc.html:53-54). The game board's frame is .rim, so its rows are rim
   cards (glass.css:238-243); Settings rows are plain. */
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
      <GlassRow material={material} className="settings-row on-screen-controls-row">
        <span className="on-screen-controls-label">On-screen</span>
        <GlassSegmented
          label="On-screen"
          value={settings.onScreenControls ?? 'auto'}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'show', label: 'Show' },
            { value: 'hide', label: 'Hide' },
          ]}
          onValueChange={(value) => onChange({ onScreenControls: value as 'auto' | 'show' | 'hide' })}
        />
      </GlassRow>
      <GlassRow material={material} className="settings-row on-screen-controls-row" data-disabled={hidden || undefined}>
        <span className="on-screen-controls-label">Buttons</span>
        <GlassSegmented
          label="Touch button side"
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
