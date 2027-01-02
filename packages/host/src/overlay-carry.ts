import type { ActionValue } from '@ogm/contracts/input';

import type { ControlAreas, Finger } from './control-areas.js';
import { STICK_TRAVEL } from './overlay-style.js';

type Point = { x: number; y: number };

/** What a finger was doing with a control when the game changed its set. */
export interface Hold {
  finger: Finger;
  /** How far the stick it steers was pushed, or centred. */
  value: Point;
  /** The button that a resting thumb holds on a stick that also taps. */
  pressing?: string;
}

/** One drawn control, as the next set of controls sees it. */
export interface Holdable {
  kind: 'stick' | 'button';
  action: string;
  /** The elements that answer for it: its drawing, and the area of a floating stick. */
  elements: HTMLElement[];
  /** The stick it steers. */
  steers?: string;
  /** The finger on it. */
  pointer(): number | undefined;
  pressing?(): string | undefined;
  usable(): boolean;
  /** Go on with a finger that is already down, without a new press. Returns the element that now gets its events. */
  take(hold: Hold): HTMLElement;
}

export const isPoint = (value: ActionValue | undefined): value is Point => typeof value === 'object' && 'x' in value;

/* An event's own fields are getters, which a spread leaves out. */
const at = ({ pointerId, pointerType, clientX, clientY }: Finger): Finger => ({
  pointerId,
  pointerType,
  clientX,
  clientY,
});

/** Where a finger on a stick pushed by `value` would have come down. */
export const originOf = ({ finger, value }: Hold): Finger => ({
  ...at(finger),
  clientX: finger.clientX - value.x * STICK_TRAVEL,
  clientY: finger.clientY - value.y * STICK_TRAVEL,
});

/* What is not laid out has no place. */
const placesOf = ({ elements }: Holdable) =>
  elements.map((element) => element.getBoundingClientRect()).filter(({ width, height }) => width > 0 && height > 0);

/** A button belongs to a spot, so its new one must lie under the old one's centre. A stick's area only has to meet. */
function samePlace(kind: Holdable['kind'], before: DOMRect[], after: DOMRect[]): boolean {
  return before.some((a) =>
    after.some((b) => {
      if (kind === 'stick') return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
      const [x, y] = [(a.left + a.right) / 2, (a.top + a.bottom) / 2];
      return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
    }),
  );
}

/**
 * The fingers on the controls now, or nothing without any. `into` comes once the next set is drawn: each of its
 * controls with the same action in the same place takes its finger over. It returns whether any did.
 */
export function carryHolds(
  controls: readonly Holdable[],
  actions: Readonly<Record<string, ActionValue>>,
  areas: ControlAreas,
): { pointerIds: number[]; into(next: readonly Holdable[]): boolean } | undefined {
  const held = controls.flatMap((control) => {
    const pointerId = control.pointer();
    const finger = pointerId === undefined ? undefined : areas.finger(pointerId);
    if (!finger) return [];
    const value = control.steers === undefined ? undefined : actions[control.steers];
    const places = placesOf(control);
    const pressing = control.pressing?.();
    return [{ control, finger: at(finger), places, value: isPoint(value) ? { ...value } : undefined, pressing }];
  });
  if (!held.length) return undefined;
  const into = (next: readonly Holdable[]) => {
    const lost: number[] = [];
    for (const { control, finger, places, value, pressing } of held) {
      const to = next.find(
        (other) =>
          other.kind === control.kind &&
          other.action === control.action &&
          other.usable() &&
          samePlace(control.kind, places, placesOf(other)),
      );
      if (!to) {
        lost.push(finger.pointerId);
        continue;
      }
      const steering = to.steers !== undefined && to.steers === control.steers ? value : undefined;
      areas.hand(finger, to.take({ finger, value: steering ?? { x: 0, y: 0 }, pressing }));
    }
    for (const pointerId of lost) areas.forget(pointerId, true);
    return lost.length < held.length;
  };
  return { pointerIds: held.map(({ finger }) => finger.pointerId), into };
}
