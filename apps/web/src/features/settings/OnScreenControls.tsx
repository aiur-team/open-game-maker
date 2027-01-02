import type { ReactNode } from 'react';

import type { ControllerLayout, GameManifest, PlayerSettings } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassRow, GlassSegmented } from '../../components/glass';
import { ControllerDesigner, useViewport } from '../controller-editor/designer/ControllerDesigner';
import { DesignSourceRow } from '../controller-editor/designer/DesignSourceRow';
import { designerFits } from '../controller-editor/designer/design-layout';
import { useControllerDesign } from '../controller-editor/designer/useControllerDesign';
import './on-screen-controls.css';

const MODE_WORDS = [
  { value: 'auto', label: 'Auto' },
  { value: 'show', label: 'Show' },
  { value: 'hide', label: 'Hide' },
];
const MODE_ICONS = [
  { value: 'auto', label: <Icon name="sparkle" />, ariaLabel: 'Automatic' },
  { value: 'show', label: <Icon name="eye" />, ariaLabel: 'Show' },
  { value: 'hide', label: <Icon name="eyeOff" />, ariaLabel: 'Hide' },
];

type Game = { id: string; title: string };

/* The On-screen and Buttons rows. A game's sheet copies GameControls.dc.html:37-38: short names, words to choose from,
   and a .rim frame, so its rows are rim cards and its segments carry the glass rim (glass.css:237-243). Settings copies
   SettingsHierarchy.dc.html: full names, icons to choose from (core 3210), and plain rows and segments. */
export function OnScreenControls({
  settings,
  onChange,
  material,
  inputs,
  game,
  makerLayout,
  groupClassName,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
  material?: 'card';
  /** The game's inputs; with them and the game the player designs this game's on-screen controller (core #3402). */
  inputs?: GameManifest['inputs'];
  game?: Game;
  /** The layout the maker of the game gives every player; the player's own goes on top. */
  makerLayout?: ControllerLayout;
  /** Joins the rows into one box; the designer sits below it, so the box keeps its rounded foot and gap. */
  groupClassName?: string;
}) {
  const hidden = settings.onScreenControls === 'hide';
  const sheet = material === 'card';
  const wrap = (rows: ReactNode) => (groupClassName ? <div className={groupClassName}>{rows}</div> : rows);
  const rows = (
    <>
      <GlassRow material={material} className="settings-row on-screen-controls-row row">
        <span className={sheet ? 'on-screen-controls-label lbl' : 'on-screen-controls-name'}>
          {sheet ? 'On-screen' : 'On-screen controls'}
        </span>
        <GlassSegmented
          label={sheet ? 'On-screen' : 'On-screen controls'}
          className="seg"
          appearance={sheet ? 'default' : 'touch-icons'}
          rim={sheet ? 'glass' : 'line'}
          material={sheet ? undefined : 'canvas'}
          value={settings.onScreenControls ?? 'auto'}
          options={sheet ? MODE_WORDS : MODE_ICONS}
          onValueChange={(value) => onChange({ onScreenControls: value as 'auto' | 'show' | 'hide' })}
        />
      </GlassRow>
      <GlassRow
        material={material}
        className="settings-row on-screen-controls-row row"
        data-disabled={hidden || undefined}
      >
        <span className={sheet ? 'on-screen-controls-label lbl' : 'on-screen-controls-name'}>
          {sheet ? 'Buttons' : 'Touch buttons'}
        </span>
        <GlassSegmented
          label="Touch button side"
          className="seg"
          rim={sheet ? 'glass' : 'line'}
          material={sheet ? undefined : 'canvas'}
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
      makerLayout={makerLayout}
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
  makerLayout,
  settings,
  onChange,
  material,
  rows,
  wrap,
}: {
  inputs: GameManifest['inputs'];
  game: Game;
  makerLayout?: ControllerLayout;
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
    base: makerLayout,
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
            game={game}
            saved={settings.controllerLayout !== undefined}
            onChange={(source) => void design.choose(source)}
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
