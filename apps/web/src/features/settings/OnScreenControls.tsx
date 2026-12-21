import type { ReactNode } from 'react';

import type { GameManifest, PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassRow, GlassSegmented } from '../../components/glass';
import { ControllerDesigner, useViewport } from '../controller-editor/designer/ControllerDesigner';
import { DesignSourceRow } from '../controller-editor/designer/DesignSourceRow';
import { designerFits } from '../controller-editor/designer/design-layout';
import { useControllerDesign } from '../controller-editor/designer/useControllerDesign';
import './on-screen-controls.css';

type Game = { id: string; title: string };

/* The On-screen and Buttons rows of the GameControls and SettingsControls boards
   (GameControls.dc.html:37-38, SettingsControls.dc.html:53-54). The game board's frame is .rim, so its rows are rim
   cards and its segments carry the glass rim (glass.css:237-243); Settings rows and segments are plain. */
export function OnScreenControls({
  settings,
  onChange,
  material,
  inputs,
  game,
  groupClassName,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  material?: 'card';
  /** The game's inputs; with them and the game the player designs this game's on-screen controller (core #3402). */
  inputs?: GameManifest['inputs'];
  game?: Game;
  /** Joins the rows into one box; the designer sits below it, so the box keeps its rounded foot and gap. */
  groupClassName?: string;
}) {
  const hidden = settings.onScreenControls === 'hide';
  const wrap = (rows: ReactNode) => (groupClassName ? <div className={groupClassName}>{rows}</div> : rows);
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
    </>
  );
  if (!inputs || !game || !designerFits(inputs)) return wrap(rows);
  return (
    <DesignedControls
      inputs={inputs}
      game={game}
      settings={settings}
      onChange={onChange}
      material={material}
      rows={rows}
      wrap={wrap}
    />
  );
}

/* The rows box ends with Edit; the designer sits below it. */
function DesignedControls({
  inputs,
  game,
  settings,
  onChange,
  material,
  rows,
  wrap,
}: {
  inputs: GameManifest['inputs'];
  game: Game;
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  material?: 'card';
  rows: ReactNode;
  wrap(rows: ReactNode): ReactNode;
}) {
  const hidden = settings.onScreenControls === 'hide';
  const frame = useViewport();
  const design = useControllerDesign({
    inputs,
    gameId: game.id,
    value: settings.controllerLayout,
    onChange: (controllerLayout) => onChange({ controllerLayout }),
    frame,
    side: settings.touchSide,
  });
  return (
    <>
      {wrap(
        <>
          {rows}
          <DesignSourceRow
            material={material}
            disabled={hidden}
            value={design.source}
            title={design.title}
            game={game}
            onChange={(source, title) => void design.choose(source, title)}
          />
        </>,
      )}
      <ControllerDesigner
        key={design.seedKey}
        hidden={hidden}
        inputs={inputs}
        seed={design.seed}
        frame={frame}
        onSave={design.save}
      />
    </>
  );
}
