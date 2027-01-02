import type { EditorField } from '@ogm/contracts/browser';

import type { ControlContext } from '../control-context';

type WidgetField = Extract<EditorField, { kind: 'toggle' | 'choice' | 'slider' | 'asset' }>;

/** A field as the editor's control inputs and asset picker take it. It has no place in the design document. */
export function fieldContext(field: WidgetField, value: unknown): ControlContext {
  const { id, label } = field;
  return {
    control: { id, label, scope: 'global', path: '', widget: field, default: field.default },
    targets: 'global',
    value,
    scopeLabel: '',
  };
}
