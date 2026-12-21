import type { ControllerLayout, GameManifest } from '@ogm/contracts/browser';
import { useRef, useState } from 'react';

import { GlassButton, GlassSegmented } from '../../components/glass';
import { ControlInspector } from './ControlInspector';
import { ControllerStage } from './ControllerStage';
import { rekey, setControls } from './edits';
import { centreOf, controlElements, placeIn, shapeOf, type ControlId } from './layout';
import { PresetIcon } from './preset-icons';
import { PRESETS, presetSet, type PresetId } from './presets';
import './controller-editor.css';

const PRESET_NAMES: Record<PresetId, string> = {
  game: 'Game default',
  diamond: 'Stick and diamond buttons',
  dpad: 'D-pad and buttons',
  stick: 'Stick and buttons',
  aim: 'Stick and aim stick',
};

/** The preset a stored layout started from, matched by its set, else the game's own. */
const presetOf = (inputs: GameManifest['inputs'], layout: ControllerLayout | undefined): PresetId =>
  PRESETS.find((id) => layout?.set && JSON.stringify(presetSet(inputs, id)) === JSON.stringify(layout.set)) ?? 'game';

/**
 * The controller editor (core #3402): pick a preset, then tap a control on the live host layout to place it anywhere,
 * resize, remap or float it. The game passes its inputs in; the editor only changes the layout, and the host draws it
 * exactly as in play. Reset clears the layout back to the game's default (undefined).
 */
export function ControllerEditor({
  inputs,
  frame,
  backdrop,
  value,
  onChange,
  initialSelected,
}: {
  inputs: GameManifest['inputs'];
  frame: { width: number; height: number };
  backdrop?: string;
  value: ControllerLayout | undefined;
  onChange(layout: ControllerLayout | undefined): void;
  initialSelected?: ControlId;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [preset, setPreset] = useState(() => presetOf(inputs, value));
  const [selected, setSelected] = useState(initialSelected);
  const shape = shapeOf(frame);
  const set = value?.set ?? inputs.controls?.gameplay;
  const entry = setControls(set).find((item) => item.id === selected);
  const choose = (next: PresetId) => {
    setPreset(next);
    setSelected(undefined);
    const chosen = presetSet(inputs, next);
    onChange(next === 'game' || !chosen ? undefined : { version: 1, set: chosen });
  };
  const resize = (id: ControlId, size: number) => {
    const element = layer.current && controlElements(layer.current).get(id);
    const at = value?.[shape]?.[id] ?? (element && centreOf(layer.current!, element));
    if (at) onChange(placeIn(value, shape, id, { x: at.x, y: at.y, size }));
  };

  return (
    <div className="ogm-controller-editor">
      <ControllerStage
        inputs={inputs}
        layout={value}
        layer={layer}
        frame={frame}
        backdrop={backdrop}
        selected={entry?.id}
        onSelect={setSelected}
        onPlace={(id, place) => onChange(placeIn(value, shape, id, place))}
      />
      <div className="ogm-controller-presets">
        <GlassSegmented
          label="Layout"
          appearance="icons"
          value={preset}
          options={PRESETS.map((id) => ({
            value: id,
            label: <PresetIcon preset={id} inputs={inputs} />,
            ariaLabel: PRESET_NAMES[id],
            disabled: !presetSet(inputs, id),
          }))}
          onValueChange={(next) => choose(next as PresetId)}
        />
      </div>
      {set && entry && (
        <ControlInspector
          inputs={inputs}
          set={set}
          entry={entry}
          size={Math.round((value?.[shape]?.[entry.id]?.size ?? 1) * 100)}
          onSet={(next, id) => {
            const layout = { ...value, version: 1 as const, set: next };
            onChange(id ? rekey(layout, entry.id, id) : layout);
            if (id) setSelected(id);
          }}
          onSize={(size) => resize(entry.id, size / 100)}
        />
      )}
      <GlassButton block onClick={() => choose('game')}>
        Reset
      </GlassButton>
    </div>
  );
}
