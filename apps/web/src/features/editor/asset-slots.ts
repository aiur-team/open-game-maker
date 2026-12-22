import type { ControlDecl } from '@ogm/contracts/browser';

import type { ControlContext } from './Inspector';

/** What a sound slot plays. Every other control, an animation slot too, has none. */
export function soundKind({ widget }: ControlDecl): 'music' | 'sfx' | undefined {
  return widget.kind === 'asset' && widget.assetKind !== 'animation' ? widget.assetKind : undefined;
}

/** A slot for music or effects. It may play nothing: `null` in a single slot, an empty list in a pool. */
export function isSoundSlot(control: ControlDecl): boolean {
  return soundKind(control) !== undefined;
}

/** A slot that holds a list of assets instead of one. */
export function isPool({ widget }: ControlDecl): boolean {
  return widget.kind === 'asset' && widget.list === true;
}

type Slot = Pick<ControlContext, 'control' | 'value'>;
type SlotPick = { id: string };

/** The assets in a slot, in order: one at most, except in a pool. */
export function slotPicks({ value }: Slot): SlotPick[] {
  const picks: unknown[] = Array.isArray(value) ? value : [value];
  return picks.filter(
    (pick): pick is SlotPick => typeof (pick as Partial<SlotPick> | null | undefined)?.id === 'string',
  );
}

/**
 * The slot's value with these assets: more of them in a pool, another one in a single slot. A slot never holds the same
 * asset twice, so `undefined` means that nothing changes.
 */
export function withPicks(slot: Slot, ids: readonly string[]): SlotPick | SlotPick[] | undefined {
  const picks = slotPicks(slot);
  const added = [...new Set(ids)].filter((id) => !picks.some((pick) => pick.id === id)).map((id) => ({ id }));
  if (added.length === 0) return undefined;
  return isPool(slot.control) ? [...picks, ...added] : added[0];
}

/** The slot's value without an asset. A sound slot that is emptied plays nothing. */
export function withoutPick(slot: Slot, id: string): SlotPick[] | null {
  return isPool(slot.control) ? slotPicks(slot).filter((pick) => pick.id !== id) : null;
}
