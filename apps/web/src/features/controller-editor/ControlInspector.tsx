import { touchIconSchema, type GameManifest, type TouchIcon } from '@ogm/contracts/browser';
import { actionLabel } from '@ogm/contracts/touch-icons';
import { useId } from 'react';

import { GlassRow, GlassSegmented, GlassSelect, GlassSlider } from '../../components/glass';
import { isFloating, remap, setControls, setFloating, setIcon, setTap, type ControlEntry } from './edits';
import type { ControlId } from './layout';
import type { ControlSet } from './presets';

const actionsOf = (inputs: GameManifest['inputs'], kind: 'stick' | 'button') =>
  Object.keys(inputs.actions).filter((action) => inputs.actions[action] === kind);

function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange(value: string): void;
}) {
  const id = useId();
  return (
    <GlassRow className="ogm-controller-row">
      <label htmlFor={id}>{label}</label>
      <GlassSelect id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([option, words]) => (
          <option key={option} value={option}>
            {words}
          </option>
        ))}
      </GlassSelect>
    </GlassRow>
  );
}

/** Settings of the selected control: what it does, its icon, its size, and whether it floats to the thumb. */
export function ControlInspector({
  inputs,
  set,
  entry,
  size,
  buttonsFloat,
  onSet,
  onSize,
  onButtonsFloat,
}: {
  inputs: GameManifest['inputs'];
  set: ControlSet;
  entry: ControlEntry;
  size: number;
  buttonsFloat: boolean;
  onSet(set: ControlSet, select?: ControlId): void;
  onSize(size: number): void;
  onButtonsFloat(floating: boolean): void;
}) {
  const sizeId = useId();
  const words = (action: string) => [action, actionLabel(action)] as const;
  const kind = entry.kind === 'button' ? 'button' : 'stick';
  const button = set.buttons.find((item) => item.action === entry.action);
  const taken = new Set(setControls(set).flatMap((item) => (item.id === entry.id ? [] : [item.action])));
  const free = actionsOf(inputs, kind).filter((action) => !taken.has(action));
  const floating = entry.kind === 'button' ? buttonsFloat : isFloating(set, entry.kind);
  return (
    <div className="ogm-controller-rows">
      <SelectRow
        label="Action"
        value={entry.action}
        options={free.map(words)}
        onChange={(action) => onSet(remap(set, entry, action), `${kind}:${action}`)}
      />
      {button && (
        <SelectRow
          label="Icon"
          value={button.icon}
          options={touchIconSchema.options.map((icon) => [icon, actionLabel(icon)] as const)}
          onChange={(icon) => onSet(setIcon(set, button.action, icon as TouchIcon))}
        />
      )}
      {entry.kind === 'aim' && (
        <SelectRow
          label="Tap"
          value={set.secondStickTap ?? ''}
          options={[['', 'Nothing'], ...actionsOf(inputs, 'button').map(words)]}
          onChange={(action) => onSet(setTap(set, action || undefined))}
        />
      )}
      <GlassRow className="ogm-controller-row">
        <label htmlFor={sizeId}>Size</label>
        <GlassSlider
          id={sizeId}
          min={60}
          max={160}
          step={10}
          value={size}
          displayValue={`${size}%`}
          onChange={(event) => onSize(Number(event.target.value))}
        />
      </GlassRow>
      {entry.kind !== 'dpad' && (
        <GlassRow className="ogm-controller-row">
          <span>Place</span>
          <GlassSegmented
            label="Place"
            block
            value={floating ? 'float' : 'static'}
            options={[
              { value: 'float', label: 'Float' },
              { value: 'static', label: 'Static' },
            ]}
            onValueChange={(value) =>
              entry.kind === 'button'
                ? onButtonsFloat(value === 'float')
                : onSet(setFloating(set, entry.kind, value === 'float'))
            }
          />
        </GlassRow>
      )}
    </div>
  );
}
