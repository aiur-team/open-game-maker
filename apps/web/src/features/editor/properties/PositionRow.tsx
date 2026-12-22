import { useState } from 'react';

import { GlassDevControl, GlassInput } from '../../../components/glass';

type Position = readonly [number, number, number];
export type Axis = 0 | 1 | 2;
const names = ['X', 'Y', 'Z'] as const;

/** Where a thing stands, one box for each way it can move. */
export function PositionRow({
  position,
  axes,
  disabled,
  onMove,
}: {
  position: Position;
  axes: readonly Axis[];
  disabled?: boolean;
  onMove(position: [number, number, number]): void;
}) {
  return (
    <GlassDevControl label="Position">
      <div className="axes" role="group" aria-label="Position">
        {axes.map((axis) => (
          <AxisInput
            key={axis}
            name={names[axis]}
            value={position[axis]}
            disabled={disabled}
            onChange={(value) => {
              const next: [number, number, number] = [...position];
              next[axis] = value;
              onMove(next);
            }}
          />
        ))}
      </div>
    </GlassDevControl>
  );
}

function AxisInput({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: number;
  disabled?: boolean;
  onChange(value: number): void;
}) {
  /** What is typed, which is not always a number yet: "", "-", "1.". */
  const [typed, setTyped] = useState<string>();
  const shown = String(Number(value.toFixed(2)));
  const settle = () => {
    setTyped(undefined);
    if (typed && Number(typed) !== Number(shown)) onChange(Number(typed));
  };
  return (
    <label className="axis">
      <span aria-hidden="true">{name}</span>
      <GlassInput
        type="number"
        step="any"
        aria-label={`Position ${name}`}
        value={typed ?? shown}
        disabled={disabled}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onBlur={settle}
        onKeyDown={(event) => {
          if (event.key === 'Enter') settle();
        }}
      />
    </label>
  );
}
