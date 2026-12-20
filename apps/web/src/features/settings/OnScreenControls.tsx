import { useState, type ReactNode } from 'react';

import type { GameManifest, PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassRow, GlassSegmented } from '../../components/glass';
import { ControllerEditor } from '../controller-editor/ControllerEditor';
import './on-screen-controls.css';

export function OnScreenControls({
  settings,
  onChange,
  inputs,
  children,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  /** The game's inputs; with them the player can lay out this game's on-screen controller. */
  inputs?: GameManifest['inputs'];
  children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const shown = settings.onScreenControls !== 'hide';
  return (
    <>
      {children}
      <GlassRow className="settings-row on-screen-controls-row">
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
      <GlassRow className="settings-row on-screen-controls-row">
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
      {inputs && (
        <GlassRow className="settings-row on-screen-controls-row">
          <span>Controller layout</span>
          <GlassButton
            size="sm"
            disabled={!shown}
            aria-expanded={editing && shown}
            onClick={() => setEditing(!editing)}
          >
            {editing && shown ? 'Done' : 'Edit'}
          </GlassButton>
        </GlassRow>
      )}
      {inputs && editing && shown && (
        <ControllerEditor
          inputs={inputs}
          frame={{ width: window.innerWidth, height: window.innerHeight }}
          value={settings.controllerLayout}
          onChange={(controllerLayout) => onChange({ controllerLayout })}
        />
      )}
    </>
  );
}
