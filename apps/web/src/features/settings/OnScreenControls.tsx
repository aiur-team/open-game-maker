import { useState } from 'react';

import type { GameManifest, PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassRow, GlassSegmented } from '../../components/glass';
import { ControllerEditor } from '../controller-editor/ControllerEditor';
import { ControllerDesignMock } from '../controller-editor/mock/ControllerDesignMock';
import { controllerDesignMock } from '../controller-editor/mock/flag';
import './on-screen-controls.css';

/* The On-screen and Buttons rows of the GameControls and SettingsControls boards
   (GameControls.dc.html:37-38, SettingsControls.dc.html:53-54). The game board's frame is .rim, so its rows are rim
   cards and its segments carry the glass rim (glass.css:237-243); Settings rows and segments are plain. */
export function OnScreenControls({
  settings,
  onChange,
  material,
  inputs,
  groupClassName,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  material?: 'card';
  /** The game's inputs; with them the player can lay out this game's on-screen controller (core #3402). */
  inputs?: GameManifest['inputs'];
  /** Joins the rows into one box; the open editor sits below it, so the box keeps its rounded foot and gap. */
  groupClassName?: string;
}) {
  const hidden = settings.onScreenControls === 'hide';
  const [editing, setEditing] = useState(false);
  const rows = (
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
      {inputs && (
        <GlassRow
          material={material}
          className="settings-row on-screen-controls-row row"
          data-disabled={hidden || undefined}
        >
          <span className="on-screen-controls-label lbl">Layout</span>
          <GlassButton
            size="sm"
            disabled={hidden}
            aria-expanded={editing && !hidden}
            onClick={() => setEditing(!editing)}
          >
            {editing && !hidden ? 'Done' : 'Edit'}
          </GlassButton>
        </GlassRow>
      )}
    </>
  );
  return (
    <>
      {groupClassName ? <div className={groupClassName}>{rows}</div> : rows}
      {inputs && editing && !hidden && controllerDesignMock() && (
        <ControllerDesignMock inputs={inputs} frame={{ width: window.innerWidth, height: window.innerHeight }} />
      )}
      {inputs && editing && !hidden && !controllerDesignMock() && (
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
