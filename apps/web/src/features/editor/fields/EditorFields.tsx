import type { ReactNode } from 'react';

import type { EditorField } from '@ogm/contracts/browser';

import { GlassBoardButton, GlassDevControl, GlassRange } from '../../../components/glass';
import { ControlWidget } from './ControlWidget';
import { AssetField } from './AssetField';
import { fieldContext } from './field-context';

/** A field's value in `values`, or its declared default. A catalogue pick has none until the creator picks. */
function startingValue(field: EditorField, values: Readonly<Record<string, unknown>>): unknown {
  return (Object.hasOwn(values, field.id) ? values[field.id] : undefined) ?? field.default;
}

/** Each field's starting value: the item's own `data` where it names the field, otherwise the declared default. */
export function fieldDefaults(
  fields: readonly EditorField[],
  data: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const starting = fields.map((field) => [field.id, startingValue(field, data)] as const);
  return Object.fromEntries(starting.filter(([, value]) => value !== undefined));
}

/** The inputs for a game's declared fields: toggle, choice, tags, slider, range or a catalogue pick. */
export function EditorFields({
  fields,
  values,
  onChange,
  disabled,
}: {
  fields: readonly EditorField[];
  /** By field id. A field without a value shows its default. */
  values: Readonly<Record<string, unknown>>;
  onChange(id: string, value: unknown): void;
  disabled?: boolean;
}): ReactNode {
  return fields.map((field) => (
    <GlassDevControl key={field.id} label={field.label}>
      <FieldInput
        field={field}
        value={startingValue(field, values)}
        onChange={(value) => onChange(field.id, value)}
        disabled={disabled}
      />
    </GlassDevControl>
  ));
}

const isRange = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every((end) => typeof end === 'number');

function FieldInput({
  field,
  value,
  onChange,
  disabled,
}: {
  field: EditorField;
  value: unknown;
  onChange(value: unknown): void;
  disabled?: boolean;
}) {
  switch (field.kind) {
    case 'asset':
      return <AssetField field={field} value={value} onChange={onChange} disabled={disabled} />;
    case 'tags': {
      const picked: readonly unknown[] = Array.isArray(value) ? value : field.default;
      return (
        <div className="tags" role="group" aria-label={field.label}>
          {field.options.map(({ value: tag, label }) => (
            <GlassBoardButton
              key={tag}
              className="tag"
              aria-pressed={picked.includes(tag)}
              disabled={disabled}
              onClick={() =>
                onChange(picked.includes(tag) ? picked.filter((entry) => entry !== tag) : [...picked, tag])
              }
            >
              {label}
            </GlassBoardButton>
          ))}
        </div>
      );
    }
    case 'range': {
      const [low, high] = isRange(value) ? value : field.default;
      return (
        <GlassRange
          label={field.label}
          min={field.min}
          max={field.max}
          step={field.step}
          value={[low, high]}
          displayValue={`${low === high ? low : `${low}–${high}`}${field.unit ?? ''}`}
          disabled={disabled}
          onValueChange={onChange}
        />
      );
    }
    default:
      return (
        <ControlWidget
          context={fieldContext(field, value)}
          sliderState={{}}
          disabled={disabled}
          onCommand={(command) => command.op === 'set' && onChange(command.value)}
        />
      );
  }
}
