import { useState, type ComponentProps } from 'react';

import type { EditorCommand, PlacementResult } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import {
  GlassButton,
  GlassInput,
  GlassOrb,
  GlassSegmented,
  GlassSelect,
  GlassSlider,
  GlassSwitch,
} from '../../../components/glass';
import type { ControlContext } from '../control-context';
import type { InstanceCountChange } from '../instanceCount';

export function ControlWidget({
  context,
  onCommand,
  onInstanceCount,
  onPickAsset,
  sliderState,
  suggested,
  disabled,
}: {
  context: ControlContext;
  onCommand(command: EditorCommand): void;
  onInstanceCount?(change: InstanceCountChange): Promise<PlacementResult>;
  onPickAsset?(context: ControlContext, opener: HTMLButtonElement): void;
  sliderState?: Pick<ComponentProps<typeof GlassSlider>, 'changed' | 'reset'>;
  /** The value the chat suggests (#4461). */
  suggested?: unknown;
  disabled?: boolean;
}) {
  const { control, targets } = context;
  const [instanceError, setInstanceError] = useState<string>();
  const [changingInstances, setChangingInstances] = useState(false);
  const set = (value: unknown) => onCommand({ op: 'set', control: control.id, targets, value });
  switch (control.widget.kind) {
    case 'asset':
      return (
        <GlassButton
          size="sm"
          // The picker changes one asset. A pool has a list of them.
          disabled={disabled || !onPickAsset || control.widget.list}
          onClick={(event) => onPickAsset?.(context, event.currentTarget)}
        >
          {control.label}
        </GlassButton>
      );
    case 'toggle': {
      const value = context.value === true;
      return (
        <GlassSwitch
          className="toggle-control"
          aria-label={control.label}
          checked={value}
          disabled={disabled}
          onCheckedChange={set}
        />
      );
    }
    case 'slider': {
      const value = numberValue(context.value, control.default, control.widget.min);
      return (
        <GlassSlider
          aria-label={control.label}
          min={control.widget.min}
          max={control.widget.max}
          step={control.widget.step}
          value={value}
          disabled={disabled}
          displayValue={
            sliderState && typeof context.value === 'number'
              ? `${context.value}${control.widget.unit ?? ''}`
              : undefined
          }
          {...sliderState}
          suggested={
            typeof suggested === 'number'
              ? { value: suggested, label: `${suggested}${control.widget.unit ?? ''}` }
              : undefined
          }
          onChange={(event) => set(event.currentTarget.valueAsNumber)}
        />
      );
    }
    case 'count': {
      const instances =
        control.widget.semantics === 'instances' && targets !== 'global' && context.prefab !== undefined;
      const value = instances ? targets.length : numberValue(context.value, control.default, control.widget.min);
      const change = (direction: -1 | 1) => {
        if (!instances) {
          set(value + direction);
          return;
        }
        if (onInstanceCount === undefined || context.prefab === undefined) {
          setInstanceError('Instance editing is unavailable.');
          return;
        }
        setChangingInstances(true);
        void onInstanceCount({ direction, prefab: context.prefab, targetIds: targets })
          .then((result) => setInstanceError(result.ok ? undefined : result.reason))
          .finally(() => setChangingInstances(false));
      };
      return (
        <>
          <div className="count-control">
            <GlassOrb
              size="sm"
              aria-label={`Decrease ${control.label}`}
              disabled={disabled || changingInstances || value <= control.widget.min}
              onClick={() => change(-1)}
            >
              <Icon name="minus" />
            </GlassOrb>
            <output>{value}</output>
            <GlassOrb
              size="sm"
              aria-label={`Increase ${control.label}`}
              disabled={disabled || changingInstances || value >= control.widget.max}
              onClick={() => change(1)}
            >
              <Icon name="plus" />
            </GlassOrb>
          </div>
          {instanceError ? <small role="alert">{instanceError}</small> : null}
        </>
      );
    }
    case 'choice':
      if (control.widget.options.length <= 4) {
        return (
          <GlassSegmented
            label={control.label}
            value={typeof context.value === 'string' ? context.value : ''}
            options={control.widget.options.map((option) => ({ ...option, suggested: option.value === suggested }))}
            disabled={disabled}
            onValueChange={set}
          />
        );
      }
      return (
        <GlassSelect
          aria-label={control.label}
          value={String(context.value ?? control.default)}
          disabled={disabled}
          onChange={(event) => set(event.currentTarget.value)}
        >
          {control.widget.options.map((option) => (
            <option value={option.value} key={option.value}>
              {option.label}
            </option>
          ))}
        </GlassSelect>
      );
    case 'color':
      return (
        <GlassInput
          variant="plain"
          aria-label={control.label}
          type="color"
          disabled={disabled}
          value={typeof context.value === 'string' ? context.value : String(control.default)}
          onChange={(event) => set(event.currentTarget.value)}
        />
      );
    case 'text':
      return (
        <GlassInput
          aria-label={control.label}
          type="text"
          disabled={disabled}
          maxLength={control.widget.maxLength}
          value={typeof context.value === 'string' ? context.value : String(control.default)}
          onChange={(event) => set(event.currentTarget.value)}
        />
      );
    default:
      return null;
  }
}

function numberValue(value: unknown, fallback: unknown, minimum: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof fallback === 'number' && Number.isFinite(fallback)) return fallback;
  return minimum;
}
