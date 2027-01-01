import { useState } from 'react';

import type { ControlDecl } from '@ogm/contracts/browser';
import { moveCurve } from '@ogm/design-log/browser';

import { curvePoint, GlassCurve } from '../../../components/glass';
import { fittedCurve } from '../panel-changes';
import { isSame } from './control-inputs';
import { useLinkedDraft } from './linked-draft';
import { SettingFrame, type SettingRowProps } from './SettingFrame';

type CurveWidget = Extract<ControlDecl['widget'], { kind: 'curve' }>;

/** A setting with one number for each level, lap or wave. */
export function CurveInput({ context, disabled, shipped, ...frame }: SettingRowProps) {
  const { control } = context;
  const { axis, first = 1, min, max, step, unit = '', shape } = control.widget as CurveWidget;
  const { draft, move, settle, row } = useLinkedDraft(context);
  const [picked, setPicked] = useState(0);
  const saved = context.value as number[];
  const values = ((frame.compared ?? draft)?.value as number[] | undefined) ?? saved;
  const at = Math.min(picked, values.length - 1);
  /* It may follow another setting for its length, and has then no change of its own. */
  const normal = (fittedCurve(control, shipped, values) ?? shipped) as number[] | undefined;
  /* The way back has a place of its own here, so it can come up under the hand. */
  const changed = normal ? !isSame(values, normal) : frame.changed;
  return (
    <SettingFrame
      context={context}
      {...frame}
      changed={changed}
      wide={{ at: curvePoint(axis, first + at), value: `${values[at]}${unit}` }}
      {...row}
    >
      <GlassCurve
        label={control.label}
        {...{ axis, first, values, min, max, step, unit, at }}
        normal={changed ? normal : undefined}
        disabled={disabled || frame.compared !== undefined}
        onPick={(next) => {
          settle();
          setPicked(next);
        }}
        onMove={(next) => move(moveCurve(saved, at, next, shape))}
      />
    </SettingFrame>
  );
}
