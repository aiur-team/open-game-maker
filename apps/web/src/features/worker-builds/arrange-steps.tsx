import { useState } from 'react';
import type { BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { GlassGrip, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';

/** Puts a step of the plan right before another one, or last. */
export type MoveStep = (move: { step: number; before: number | null }) => void;

/**
 * The pencil beside the plan's numbers, and while it is on a handle at each step (#4852; board build-order-move).
 * Without `move` the order is not the maker's to change, and there is neither.
 */
export function useArrange(tickets: readonly BuildOrderTicket[], move: MoveStep | undefined) {
  const [on, setOn] = useState(false);
  const steps = tickets.flatMap(({ number }) => (number == null ? [] : [number]));
  const canMove = move && steps.length > 1 && steps.length === tickets.length;
  const isOn = Boolean(canMove) && on;
  return {
    /** Goes on the element that holds the steps, each of them a `[data-grip-row]`. */
    grips: isOn || undefined,
    button: canMove && (
      <GlassOrb
        size="sm"
        className="activity-build-arrange"
        aria-label="Change the order"
        pressed={on}
        onClick={() => setOn(!on)}
      >
        <Icon name="edit" />
      </GlassOrb>
    ),
    grip: ({ number, title }: BuildOrderTicket) =>
      isOn && (
        <GlassGrip
          label={`Move ${title}`}
          index={steps.indexOf(number!)}
          count={steps.length}
          onMove={(to) => move!({ step: number!, before: steps.filter((other) => other !== number)[to] ?? null })}
        />
      ),
  };
}
