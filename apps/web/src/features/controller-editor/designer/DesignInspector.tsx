import { touchIconSchema, type GameManifest, type TouchIcon } from '@ogm/contracts/browser';
import { actionLabel, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';
import { useId } from 'react';

import { GlassButton, GlassOrb, GlassRow, GlassSegmented, GlassSelect, GlassSlider } from '../../../components/glass';
import type { DesignControl } from './design-model';

/** The host's button icons plus No icon first, the default for every new control. Drawings shared by two icons show once. */
function IconGrid({ value, onChange }: { value?: TouchIcon; onChange(icon: TouchIcon | undefined): void }) {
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
        <GlassOrb size="sm" aria-label="No icon" pressed={!value} onClick={() => onChange(undefined)}>
          <span className="ogm-design-no-icon" />
        </GlassOrb>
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

/**
 * Settings of the tapped control: its type, icon (not on a D-pad), size and game action; a joystick adds Fixed or Floating, and a
 * floating one asks for its area on the canvas.
 */
export function DesignInspector({
  inputs,
  control,
  marking,
  canBe,
  takenActions,
  onEdit,
  onMarkArea,
  onRemove,
}: {
  inputs: GameManifest['inputs'];
  control: DesignControl;
  marking: boolean;
  /** Whether it can become this kind within what the host draws (two joysticks or one D-pad, five buttons). */
  canBe(type: DesignControl['type'] | 'dpad'): boolean;
  /** Actions other controls already do; each action plays from one control. */
  takenActions: ReadonlySet<string>;
  onEdit(patch: Partial<Omit<DesignControl, 'id' | 'group'>>): void;
  onMarkArea(): void;
  onRemove(): void;
}) {
  const sizeId = useId();
  const actionId = useId();
  const stick = control.type === 'stick' && !control.dpad;
  const actions = Object.keys(inputs.actions).filter((action) => inputs.actions[action] === control.type);
  return (
    <div className="ogm-controller-rows" aria-label="Control settings" role="group">
      <GlassRow className="ogm-controller-row">
        <span>Type</span>
        <GlassSegmented
          label="Type"
          block
          value={control.dpad ? 'dpad' : control.type}
          options={[
            { value: 'button', label: 'Button', disabled: !canBe('button') },
            { value: 'stick', label: 'Joystick', disabled: !canBe('stick') },
            { value: 'dpad', label: 'D-pad', disabled: !canBe('dpad') },
          ]}
          onValueChange={(type) =>
            onEdit(
              type === 'dpad'
                ? { type: 'stick', dpad: true, float: undefined, zone: undefined, icon: undefined }
                : { type: type as DesignControl['type'], dpad: undefined },
            )
          }
        />
      </GlassRow>
      {stick && (
        <GlassRow className="ogm-controller-row">
          <span>Place</span>
          <GlassSegmented
            label="Place"
            block
            value={control.float ? 'float' : 'fixed'}
            options={[
              { value: 'fixed', label: 'Fixed' },
              { value: 'float', label: 'Floating' },
            ]}
            onValueChange={(place) => {
              onEdit({ float: place === 'float' });
              if (place === 'float' && !control.zone) onMarkArea();
            }}
          />
        </GlassRow>
      )}
      {stick && control.float && (
        <GlassRow className="ogm-controller-row">
          <span>Area</span>
          <GlassButton
            size="sm"
            pressed={marking}
            aria-label={marking ? 'Marking: drag out the area on the preview' : undefined}
            onClick={onMarkArea}
          >
            {marking ? 'Marking' : control.zone ? 'Mark again' : 'Mark area'}
          </GlassButton>
        </GlassRow>
      )}
      {!control.dpad && <IconGrid value={control.icon} onChange={(icon) => onEdit({ icon })} />}
      <GlassRow className="ogm-controller-row">
        <label htmlFor={sizeId}>Size</label>
        <GlassSlider
          id={sizeId}
          min={60}
          max={160}
          step={5}
          value={control.size}
          displayValue={`${control.size}%`}
          onChange={(event) => onEdit({ size: Number(event.target.value) })}
        />
      </GlassRow>
      <GlassRow className="ogm-controller-row">
        <label htmlFor={actionId}>Does</label>
        <GlassSelect
          id={actionId}
          value={control.action ?? ''}
          onChange={(event) => onEdit({ action: event.target.value || undefined })}
        >
          <option value="">Nothing yet</option>
          {actions.map((action) => (
            <option key={action} value={action} disabled={takenActions.has(action)}>
              {actionLabel(action)}
            </option>
          ))}
        </GlassSelect>
      </GlassRow>
      <GlassButton block onClick={onRemove}>
        Remove control
      </GlassButton>
    </div>
  );
}
