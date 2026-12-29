import { useState } from 'react';

import { GlassBoardButton, GlassDevControl, GlassInput } from '../../../components/glass';
import { EditorIcon } from '../shell';
import type { PlacedThing, Position } from '../tools/placed-things';

const names = ['X', 'Y', 'Z'] as const;

/** Where a thing stands: a box between − and + for each way it can go, and how high in a row of its own. */
export function PositionRow({
  spot,
  disabled,
  onMove,
}: {
  spot: PlacedThing['spot'];
  disabled?: boolean;
  /** From where it is by then: a second press may come before the first is saved. */
  onMove(to: (from: Position) => Position): void;
}) {
  const { position, ground, raise, step } = spot;
  const stepper = (axis: 0 | 1 | 2, name: string, label: string) => (
    <Stepper
      {...{ name, label, step, disabled }}
      value={position[axis]}
      onChange={(change) =>
        onMove((from) => from.map((value, at) => (at === axis ? change(value) : value)) as Position)
      }
    />
  );
  return (
    <>
      {ground.length ? (
        <div className="ogm-dev-control axes" role="group" aria-label="Position">
          {ground.map((axis) => (
            <span key={axis} className="axis">
              <span aria-hidden="true">{names[axis]}</span>
              {stepper(axis, names[axis], `Position ${names[axis]}`)}
            </span>
          ))}
        </div>
      ) : null}
      {raise === undefined ? null : <GlassDevControl label="Raise">{stepper(raise, 'Raise', 'Raise')}</GlassDevControl>}
    </>
  );
}

const rounded = (value: number) => Number(value.toFixed(6));

function Stepper({
  name,
  label,
  value,
  step,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  value: number;
  step: number;
  disabled?: boolean;
  onChange(change: (value: number) => number): void;
}) {
  /** What is typed, which is not always a number yet: "", "-", "1.". */
  const [typed, setTyped] = useState<string>();
  const shown = String(Number(value.toFixed(2)));
  const settle = () => {
    setTyped(undefined);
    if (typed && Number(typed) !== Number(shown)) onChange(() => Number(typed));
  };
  const button = (icon: 'minus' | 'plus', by: number) => (
    <GlassBoardButton
      aria-label={`${name} ${icon === 'plus' ? 'more' : 'less'}`}
      disabled={disabled}
      onClick={() => onChange((now) => rounded(now + by))}
    >
      <EditorIcon name={icon} size={16} stroke={2.4} />
    </GlassBoardButton>
  );
  return (
    <span className="stepper">
      {button('minus', -step)}
      <GlassInput
        type="number"
        step="any"
        aria-label={label}
        value={typed ?? shown}
        disabled={disabled}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onBlur={settle}
        onKeyDown={(event) => {
          if (event.key === 'Enter') settle();
        }}
      />
      {button('plus', step)}
    </span>
  );
}
