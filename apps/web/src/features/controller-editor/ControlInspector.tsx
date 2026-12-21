import { touchIconSchema, type GameManifest, type TouchIcon } from '@ogm/contracts/browser';
import { actionLabel, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';
import { useId } from 'react';

import { GlassOrb, GlassRow, GlassSegmented, GlassSelect, GlassSlider } from '../../components/glass';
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

/** The host's own button icons to pick from; icons drawn the same appear once, unless one is the current pick. */
function IconPicker({ value, onChange }: { value: TouchIcon; onChange(icon: TouchIcon): void }) {
  const seen = new Set<string>();
  const icons = touchIconSchema.options.filter((icon) => {
    const fresh = !seen.has(TOUCH_ICON_SVG[icon]);
    seen.add(TOUCH_ICON_SVG[icon]);
    return fresh || icon === value;
  });
  return (
    <GlassRow className="ogm-controller-row ogm-controller-icon-row">
      <span>Icon</span>
      <div className="ogm-controller-icons" role="group" aria-label="Icon">
        {icons.map((icon) => (
          <GlassOrb
            key={icon}
            size="sm"
            aria-label={actionLabel(icon)}
            pressed={icon === value}
            onClick={() => onChange(icon)}
          >
            <span className="ogm-controller-icon" dangerouslySetInnerHTML={{ __html: TOUCH_ICON_SVG[icon] }} />
          </GlassOrb>
        ))}
      </div>
    </GlassRow>
  );
}

/** Settings of the selected control: what it does, its icon, its size, and whether a stick floats to the thumb. */
export function ControlInspector({
  inputs,
  set,
  entry,
  size,
  onSet,
  onSize,
}: {
  inputs: GameManifest['inputs'];
  set: ControlSet;
  entry: ControlEntry;
  size: number;
  onSet(set: ControlSet, select?: ControlId): void;
  onSize(size: number): void;
}) {
  const sizeId = useId();
  const words = (action: string) => [action, actionLabel(action)] as const;
  const kind = entry.kind === 'button' ? 'button' : 'stick';
  const button = set.buttons.find((item) => item.action === entry.action);
  const taken = new Set(setControls(set).flatMap((item) => (item.id === entry.id ? [] : [item.action])));
  const free = actionsOf(inputs, kind).filter((action) => !taken.has(action));
  return (
    <div className="ogm-controller-rows">
      <SelectRow
        label="Action"
        value={entry.action}
        options={free.map(words)}
        onChange={(action) => onSet(remap(set, entry, action), `${kind}:${action}`)}
      />
      {button && <IconPicker value={button.icon} onChange={(icon) => onSet(setIcon(set, button.action, icon))} />}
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
      {(entry.kind === 'stick' || entry.kind === 'aim') && (
        <GlassRow className="ogm-controller-row">
          <span>Place</span>
          <GlassSegmented
            label="Place"
            block
            value={isFloating(set, entry.kind) ? 'float' : 'static'}
            options={[
              { value: 'float', label: 'Float' },
              { value: 'static', label: 'Static' },
            ]}
            onValueChange={(value) => onSet(setFloating(set, entry.kind, value === 'float'))}
          />
        </GlassRow>
      )}
    </div>
  );
}
