import type { ControlDecl } from '@ogm/contracts';

type Values = Readonly<Record<string, unknown>>;
type Bounded = { min: number; max: number; step?: number };

/** Sums of steps such as 0.1 are not exact. */
const TOLERANCE = 1e-9;

/** A curve for a new number of values: a longer one repeats its last value, a shorter one is cut. */
export function fitCurve(values: readonly number[], length: number): number[] {
  return Array.from({ length }, (_, index) => values[Math.min(index, values.length - 1)]!);
}

/**
 * A curve with one of its values changed. Where it has a shape, the values before and after give way only as far as they
 * must. Give the curve from before the drag, not from its last step, so they come back when the hand does.
 */
export function moveCurve(
  values: readonly number[],
  index: number,
  next: number,
  shape?: 'rising' | 'falling',
): number[] {
  return values.map((value, at) => {
    if (at === index) return next;
    if (!shape) return value;
    return at < index === (shape === 'rising') ? Math.min(value, next) : Math.max(value, next);
  });
}

const boundsOf = ({ widget }: ControlDecl): Bounded | undefined =>
  widget.kind === 'slider' ? widget : widget.kind === 'count' ? { ...widget, step: 1 } : undefined;

/** The nearest value on the control's steps that is not past `value` in the given direction. */
function onStep({ min, step }: Bounded, value: number, direction: 'up' | 'down'): number {
  if (!step) return value;
  const steps = (value - min) / step;
  const whole = direction === 'up' ? Math.ceil(steps - TOLERANCE) : Math.floor(steps + TOLERANCE);
  return Number((min + whole * step).toFixed(9));
}

/**
 * The changes plus everything they move (`below` and a curve's `length`), for one transaction. A control pushes its
 * neighbour and stops where the last one in the chain has no room left. Give the values from before the drag, not from
 * its last step, so a neighbour comes back when the hand does.
 */
export function linkedChanges(
  controls: readonly ControlDecl[],
  valueOf: (control: string) => unknown,
  changes: Values,
): Record<string, unknown> {
  const byId = new Map(controls.map((control) => [control.id, control]));
  const result: Record<string, unknown> = {};
  const now = (control: ControlDecl) =>
    Object.hasOwn(result, control.id) ? result[control.id] : (valueOf(control.id) ?? control.default);

  /** The next controls that way, with how far they must stay. */
  const next = (control: ControlDecl, way: 'up' | 'down') => {
    if (way === 'down')
      return controls
        .filter(({ below }) => below?.control === control.id)
        .map((low) => ({ other: low, by: low.below!.by ?? 0 }));
    const other = control.below && byId.get(control.below.control);
    return other ? [{ other, by: control.below!.by ?? 0 }] : [];
  };
  /** How far a control can go that way before the end of its chain. `editorProblems` refuses a circle. */
  const limit = (control: ControlDecl, way: 'up' | 'down', seen: readonly string[] = []): number => {
    const bounds = boundsOf(control)!;
    const own = way === 'up' ? bounds.max : bounds.min;
    const others = next(control, way)
      .filter(({ other }) => boundsOf(other) && !seen.includes(other.id))
      .map(({ other, by }) => limit(other, way, [...seen, control.id]) + (way === 'up' ? -by : by));
    return way === 'up'
      ? onStep(bounds, Math.min(own, ...others), 'down')
      : onStep(bounds, Math.max(own, ...others), 'up');
  };
  const push = (control: ControlDecl, value: number, way: 'up' | 'down', seen: readonly string[] = []) => {
    for (const { other, by } of next(control, way)) {
      const bounds = boundsOf(other);
      if (!bounds || seen.includes(other.id)) continue;
      const edge = way === 'up' ? value + by : value - by;
      const current = Number(now(other));
      if (way === 'up' ? current >= edge - TOLERANCE : current <= edge + TOLERANCE) continue;
      const moved = onStep(bounds, edge, way);
      result[other.id] = moved;
      push(other, moved, way, [...seen, control.id]);
    }
  };

  for (const [id, value] of Object.entries(changes)) {
    const control = byId.get(id);
    const isLinked = control && (next(control, 'up').length > 0 || next(control, 'down').length > 0);
    if (!isLinked || typeof value !== 'number' || !boundsOf(control)) {
      result[id] = value;
      continue;
    }
    const held = Math.min(limit(control, 'up'), Math.max(limit(control, 'down'), value));
    result[id] = held;
    push(control, held, 'up');
    push(control, held, 'down');
  }

  for (const control of controls) {
    if (control.widget.kind !== 'curve' || typeof control.widget.length === 'number') continue;
    const source = byId.get(control.widget.length.control);
    if (!source || !(Object.hasOwn(result, control.id) || Object.hasOwn(result, source.id))) continue;
    const values = now(control);
    const length = now(source);
    if (Array.isArray(values) && values.length && typeof length === 'number' && values.length !== length)
      result[control.id] = fitCurve(values as number[], length);
  }
  return result;
}
