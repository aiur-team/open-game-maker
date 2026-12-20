import type { GameManifest } from '@ogm/contracts/browser';
import { useMemo, useState } from 'react';

import { GlassButton, GlassSegmented } from '../../components/glass';
import { ControlInspector } from './ControlInspector';
import { ControllerStage } from './ControllerStage';
import { rekey, setControls } from './edits';
import { DEFAULT_ADJUST, type Adjust, type ControlId } from './layout';
import { PresetGlyph } from './preset-icons';
import { PRESETS, presetSet, withGameplay, type PresetId } from './presets';
import './controller-editor.css';

const PRESET_NAMES: Record<PresetId, string> = {
  game: 'Game default',
  diamond: 'Diamond',
  dpad: 'D-pad and buttons',
  stick: 'Stick and buttons',
  aim: 'Stick and aim stick',
};

/**
 * The controller editor (core #3402): pick a preset, then tap a control on the live host layout to move, resize,
 * remap or float it. The game passes its inputs in; the host draws the controls exactly as in play.
 */
export function ControllerEditor({
  inputs,
  frame,
  backdrop,
  initialPreset = 'game',
  initialSelected,
}: {
  inputs: GameManifest['inputs'];
  frame: { width: number; height: number };
  backdrop?: string;
  initialPreset?: PresetId;
  initialSelected?: ControlId;
}) {
  const [preset, setPreset] = useState(initialPreset);
  const [set, setSet] = useState(() => presetSet(inputs, initialPreset));
  const [adjust, setAdjust] = useState<Record<string, Adjust>>({});
  const [selected, setSelected] = useState(initialSelected);
  const [buttonsFloat, setButtonsFloat] = useState(false);
  const staged = useMemo(() => (set ? withGameplay(inputs, set) : inputs), [inputs, set]);
  const entry = setControls(set).find((item) => item.id === selected);
  const choose = (next: PresetId) => {
    setPreset(next);
    setSet(presetSet(inputs, next));
    setAdjust({});
    setSelected(undefined);
    setButtonsFloat(false);
  };
  const change = (id: ControlId, patch: Partial<Adjust>) =>
    setAdjust((current) => ({ ...current, [id]: { ...(current[id] ?? DEFAULT_ADJUST), ...patch } }));

  return (
    <div className="ogm-controller-editor">
      <ControllerStage
        inputs={staged}
        frame={frame}
        backdrop={backdrop}
        adjust={adjust}
        selected={entry?.id}
        buttonsFloat={buttonsFloat}
        onSelect={setSelected}
        onMove={(id, offset) => change(id, { offset })}
      />
      <div className="ogm-controller-presets">
        <GlassSegmented
          label="Layout"
          appearance="icons"
          value={preset}
          options={PRESETS.map((id) => ({
            value: id,
            label: <PresetGlyph preset={id} />,
            ariaLabel: PRESET_NAMES[id],
            disabled: !presetSet(inputs, id),
          }))}
          onValueChange={(value) => choose(value as PresetId)}
        />
      </div>
      {set && entry && (
        <ControlInspector
          inputs={inputs}
          set={set}
          entry={entry}
          size={(adjust[entry.id] ?? DEFAULT_ADJUST).size}
          buttonsFloat={buttonsFloat}
          onSet={(next, id) => {
            setSet(next);
            if (!id) return;
            setAdjust((current) => rekey(current, entry.id, id));
            setSelected(id);
          }}
          onSize={(size) => change(entry.id, { size })}
          onButtonsFloat={setButtonsFloat}
        />
      )}
      <GlassButton block onClick={() => choose('game')}>
        Reset
      </GlassButton>
    </div>
  );
}
