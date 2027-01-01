import { useState } from 'react';

import { moveCurve } from '@ogm/design-log/browser';

import { curvePoint, GlassCurve, GlassDevControl } from '../../../components/glass';

const normal = [48, 38, 28, 20, 14];

export function CurveDemo() {
  const [values, setValues] = useState(normal);
  const [at, setAt] = useState(0);
  const changed = values.join() !== normal.join();
  return (
    <GlassDevControl
      label="Fall time"
      changed={changed}
      wide={{ at: curvePoint('Level', at + 1), value: String(values[at]) }}
      reset={{ label: 'Reset Fall time', onReset: () => setValues(normal) }}
    >
      <GlassCurve
        label="Fall time"
        axis="Level"
        {...{ values, at }}
        normal={changed ? normal : undefined}
        min={2}
        max={60}
        onPick={setAt}
        onMove={(next) => setValues(moveCurve(values, at, next, 'falling'))}
      />
    </GlassDevControl>
  );
}
