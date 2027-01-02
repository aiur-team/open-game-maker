import type { ControlDecl } from '@ogm/contracts/browser';

import type { Asset } from '../../routes/catalogue/api';
import type { ControlContext } from './control-context';

type Slot = Pick<ControlContext, 'control' | 'value'>;
/** An asset in a slot, and for an animation the one clip of it that plays there. */
export type SlotPick = { id: string; clip?: string };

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

/** The assets in a slot, in order: one at most, except in a pool. */
export function slotPicks({ value }: Slot): SlotPick[] {
  const picks: unknown[] = Array.isArray(value) ? value : [value];
  return picks.filter(
    (pick): pick is SlotPick => typeof (pick as Partial<SlotPick> | null | undefined)?.id === 'string',
  );
}

/**
 * The slot's value with these picks: another one in a single slot; in a pool the whole selection, where a track that was
 * `offered` selected and is no longer chosen goes, and the kept ones stay in their order. A slot never holds the same
 * pick twice, so `undefined` means that nothing changes.
 */
export function withPicks(
  slot: Slot,
  chosen: readonly SlotPick[],
  offered: readonly string[] = [],
): SlotPick | SlotPick[] | undefined {
  const picks = slotPicks(slot);
  const added = chosen.filter(({ id, clip }) => !picks.some((pick) => pick.id === id && pick.clip === clip));
  if (!isPool(slot.control)) return added[0];
  const kept = picks.filter(({ id }) => !offered.includes(id) || chosen.some((pick) => pick.id === id));
  if (added.length === 0 && kept.length === picks.length) return undefined;
  return [...kept, ...added];
}

/**
 * The clip an animation slot plays of an asset unless the creator chooses another one: the move it plays now, because
 * the characters of a pack name their moves alike, or else the first clip.
 */
export function startingClip(slot: Slot, { clips = [] }: Pick<Asset, 'clips'>): string | undefined {
  const now = slotPicks(slot)[0]?.clip;
  return (clips.find(({ name }) => name === now) ?? clips[0])?.name;
}

/** `t1:pack/dark-whispers@1` as "Dark whispers", for an asset the catalogue has not named (yet). */
export function nameFromId(id: string): string {
  const file = id.slice(id.lastIndexOf('/') + 1).split('@')[0]!;
  return file.replaceAll(/[-_.]+/gu, ' ').replace(/^./u, (initial) => initial.toUpperCase());
}

/** What the game itself calls an asset in this slot, when it has a name of its own for it. */
export function ownName({ widget }: ControlDecl, id: string): string | undefined {
  return widget.kind === 'asset' ? widget.names?.[id] : undefined;
}

/** The slot's value without an asset. A sound slot that is emptied plays nothing. */
export function withoutPick(slot: Slot, id: string): SlotPick[] | null {
  return isPool(slot.control) ? slotPicks(slot).filter((pick) => pick.id !== id) : null;
}
