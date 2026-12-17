import type { ReactNode } from 'react';

import type { PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassRow, GlassSegmented } from '../../components/glass';
import './on-screen-controls.css';

export function OnScreenControls({
  settings,
  onChange,
  children,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  children?: ReactNode;
}) {
  return (
    <>
      {children}
      <GlassRow className="ogm-surface-card settings-row on-screen-controls-row">
        <span>On-screen controls</span>
        <GlassSegmented
          label="On-screen controls"
          appearance="touch-icons"
          value={settings.onScreenControls ?? 'auto'}
          options={[
            { value: 'auto', label: <Icon name="sparkle" />, ariaLabel: 'Automatic' },
            { value: 'show', label: <Icon name="eye" />, ariaLabel: 'Show' },
            { value: 'hide', label: <Icon name="eyeOff" />, ariaLabel: 'Hide' },
          ]}
          onValueChange={(value) => onChange({ onScreenControls: value as 'auto' | 'show' | 'hide' })}
        />
      </GlassRow>
      <GlassRow className="ogm-surface-card settings-row on-screen-controls-row">
        <span>Touch buttons</span>
        <GlassSegmented
          label="Touch buttons side"
          value={settings.touchSide ?? 'right'}
          disabled={settings.onScreenControls === 'hide'}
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
