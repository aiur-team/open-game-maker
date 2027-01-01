import type { ControlDecl } from '@ogm/contracts';

type Target = { control: string; from: number; to: number };
type Dial = { targets: readonly Target[] };
type Bounded = { min: number; max: number; step?: number };

/** A dial goes from 0 to this, one at a time. */
export const DIAL_END = 20;
const TOLERANCE = 1e-9;

const boundsOf = (control: ControlDecl | undefined): Bounded | undefined =>
  control?.widget.kind === 'slider'
    ? control.widget
    : control?.widget.kind === 'count'
      ? { ...control.widget, step: 1 }
      : undefined;

/** What a dial sets at a position: each value as far along its own way, on the nearest step of its control. */
export function dialValues(dial: Dial, controls: readonly ControlDecl[], position: number): Record<string, number> {
  const at = Math.min(DIAL_END, Math.max(0, position)) / DIAL_END;
  return Object.fromEntries(
    dial.targets.flatMap(({ control: id, from, to }) => {
      const bounds = boundsOf(controls.find((control) => control.id === id));
      if (!bounds) return [];
      const exact = from + (to - from) * at;
      const { min, max, step } = bounds;
      /* The two ends are what the game declares, also off a step. */
      if (at === 0 || at === 1 || !step) return [[id, at === 1 ? to : at === 0 ? from : exact]];
      const near = min + Math.round((exact - min) / step + TOLERANCE) * step;
      return [[id, Number(Math.min(max, Math.max(min, near)).toFixed(9))]];
    }),
  );
}

/**
 * Where a dial stands with these values, or nothing when they are not on its way: one was changed by hand. Several
 * positions can set the same values; `last` is the one the hand left it at.
 */
export function dialPosition(
  dial: Dial,
  controls: readonly ControlDecl[],
  valueOf: (control: string) => unknown,
  last?: number,
): number | undefined {
  const fits = (position: number) => {
    const values = Object.entries(dialValues(dial, controls, position));
    return values.length > 0 && values.every(([id, value]) => Math.abs(Number(valueOf(id)) - value) < TOLERANCE);
  };
  if (last !== undefined && fits(last)) return last;
  const all = Array.from({ length: DIAL_END + 1 }, (_, position) => position).filter(fits);
  return all[Math.floor((all.length - 1) / 2)];
}
