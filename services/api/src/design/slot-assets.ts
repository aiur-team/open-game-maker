import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { libraryLockEntry } from '@ogm/asset-cards/lock-entry';
import {
  SLOT_ASSET_LIMIT,
  SLOT_MUSIC_PHASE,
  type ControlDecl,
  type DesignDoc,
  type EditorCommand,
} from '@ogm/contracts';
import type { LockEntry } from '@ogm/contracts/assets';
import { canonical } from '@ogm/design-log';

import type { LogLine } from '../app/types.js';
import type { CommitClient } from '../releases/commit-client.js';

/** Reports whether every selected catalogue asset was locked; never throws. */
export type SlotAssetLocker = (
  gameId: string,
  ids: readonly string[],
) => Promise<'locked' | 'refused' | 'pack-not-set-up' | 'unavailable'>;

type AssetSlot = { control: ControlDecl; target: string };

const isCatalogueId = (id: unknown): id is string => typeof id === 'string' && /^t[12]:/u.test(id);

/** Whether a value, or a value at `key`, names a catalogue asset anywhere. */
export function containsCatalogueId(value: unknown, key?: string | number): boolean {
  const pending: Array<{ value: unknown; key?: string | number }> = [{ value, key }];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (current.key === 'id' && isCatalogueId(current.value)) return true;
    if (typeof current.value === 'object' && current.value !== null) {
      pending.push(...Object.entries(current.value).map(([key, value]) => ({ key, value })));
    }
  }
  return false;
}

/** The catalogue assets in a slot: its one pick, or every pick of a pool. A `t3:` id is the game's own file. */
export function pickedIds(value: unknown): string[] {
  return [value].flat().flatMap((pick: unknown) => {
    const id = typeof pick === 'object' && pick !== null ? (pick as { id?: unknown }).id : undefined;
    return isCatalogueId(id) ? [id] : [];
  });
}

function slotValue(doc: DesignDoc, { control, target }: AssetSlot): unknown {
  return target === 'global' ? doc.globals[control.id] : doc.entities[target]?.props?.[control.id];
}

function sameValue(left: unknown, right: unknown): boolean {
  return left === undefined ? right === undefined : right !== undefined && canonical(left) === canonical(right);
}

type SlotChange = { slot: AssetSlot; value: unknown; by: 'set' | 'reset' | 'patch' };

function resetsSlot(commands: readonly EditorCommand[], { control, target }: AssetSlot): boolean {
  const command = [...commands]
    .reverse()
    .find(
      (candidate) =>
        candidate.op !== 'invoke' &&
        candidate.control === control.id &&
        (candidate.targets === 'global' ? target === 'global' : candidate.targets.includes(target)),
    );
  return command?.op === 'reset';
}

/** Every asset slot a change writes, with its new value: what the commands set, then what the patches really do. */
function changedSlots(
  controls: readonly ControlDecl[],
  before: DesignDoc,
  after: DesignDoc,
  commands: readonly EditorCommand[],
): SlotChange[] {
  const assetControls = controls.filter((control) => control.widget.kind === 'asset');
  const set = commands.flatMap((command): SlotChange[] => {
    const control = command.op === 'set' && assetControls.find(({ id }) => id === command.control);
    if (!control) return [];
    const targets = command.targets === 'global' ? ['global'] : command.targets;
    return targets.map((target) => ({ slot: { control, target }, value: command.value, by: 'set' }));
  });
  const patched = assetControls.flatMap((control) => {
    const targets = control.scope === 'global' ? ['global'] : Object.keys(after.entities);
    return targets
      .map((target): AssetSlot => ({ control, target }))
      .filter((slot) => !sameValue(slotValue(before, slot), slotValue(after, slot)))
      .map((slot): SlotChange => ({
        slot,
        value: slotValue(after, slot),
        by: resetsSlot(commands, slot) ? 'reset' : 'patch',
      }));
  });
  return [...set, ...patched];
}

/**
 * Catalogue assets a change adds to the game's slots, which its build must hold before the change is saved. What the
 * build shipped with is held already but may not be on the game's allowlist, so it is not asked for again when a slot
 * goes back to it, nor when a pool that has it gains or loses another track.
 */
export async function addedSlotAssets(options: {
  controls: readonly ControlDecl[];
  before: DesignDoc;
  after: DesignDoc;
  commands: readonly EditorCommand[];
  shipped: () => Promise<DesignDoc>;
}): Promise<string[]> {
  const { controls, before, after, commands } = options;
  let shipped: DesignDoc | undefined;
  const added = new Set<string>();
  for (const { slot, value, by } of changedSlots(controls, before, after, commands)) {
    const { widget, default: initial } = slot.control;
    const pool = widget.kind === 'asset' && widget.list === true;
    // A pool the design never wrote plays its default.
    const heldIn = (doc: DesignDoc) => pickedIds(slotValue(doc, slot) ?? (pool ? initial : undefined));
    // Picking a single slot's asset always asks for it, even the one it has.
    const held = new Set(by === 'set' && !pool ? [] : heldIn(before));
    if (pool || by === 'reset') for (const id of heldIn((shipped ??= await options.shipped()))) held.add(id);
    for (const id of pickedIds(value)) if (!held.has(id)) added.add(id);
  }
  return [...added];
}

/*
 * A picker swap only plays after a reload when the game's build ships the asset, and a build ships only locked entries
 * (#2341). This builds each id's library entry from the catalogue, as `gm assets use` would, and asks the commit
 * service to add it; that service refuses an id the game's allowlist lacks or whose rights are not clean.
 */
export function createSlotAssetLocker(options: {
  assetsRoot: string | undefined;
  commit: () => CommitClient;
  log: (line: LogLine) => void;
  today?: () => string;
}): SlotAssetLocker {
  const today = options.today ?? (() => new Date().toISOString().slice(0, 10));
  return async (gameId, ids) => {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return 'locked';
    if (wanted.length > SLOT_ASSET_LIMIT) {
      options.log({ event: 'design.slot_assets_refused', gameId, ids: wanted, reason: 'too_many_assets' });
      return 'refused';
    }
    try {
      if (options.assetsRoot === undefined) {
        options.log({ event: 'design.slot_assets_unlocked', gameId, ids: wanted, reason: 'no_asset_library' });
        return 'unavailable';
      }
      const index = await readPublishedCards(options.assetsRoot, { ids: wanted, requireCurrentSources: true });
      if (!index) {
        options.log({ event: 'design.slot_assets_unlocked', gameId, ids: wanted, reason: 'asset_index_unavailable' });
        return 'unavailable';
      }
      const entries: LockEntry[] = [];
      for (const id of wanted) {
        const built = await libraryLockEntry(options.assetsRoot, index, id, today());
        if ('entry' in built) {
          const card = index.cards.find((candidate) => candidate.id === id);
          const music = card?.kind === 'audio' && /^music(?:\/|$)/u.test(card.subkind ?? '');
          entries.push(music ? { ...built.entry, phase: SLOT_MUSIC_PHASE } : built.entry);
        } else {
          options.log({ event: 'design.slot_asset_refused', gameId, id, rule: built.refusal.rule });
          return 'refused';
        }
      }
      const result = await options.commit().execute({ kind: 'lock_slot_assets', gameId, entries });
      if (!result.ok) {
        options.log({ event: 'design.slot_assets_refused', gameId, reasons: result.verdict.reasons });
        // The game's inventory lacks the pack or is out of date, and the studio could not refresh it (#4964): its owner can.
        if (result.verdict.reasons.some((reason) => reason.detail.startsWith('asset inventory '))) {
          return 'pack-not-set-up';
        }
        return result.verdict.reasons.some(
          (reason) =>
            reason.detail.startsWith('gate error:') ||
            reason.detail === 'blocklist unavailable' ||
            reason.detail === 'host asset library verification is unavailable' ||
            reason.detail === 'github rate limited' ||
            reason.detail === 'main moved during slot asset lock',
        )
          ? 'unavailable'
          : 'refused';
      }
      options.log({ event: 'design.slot_assets_locked', gameId, ids: entries.map(({ id }) => id), sha: result.sha });
      return 'locked';
    } catch (error) {
      options.log({
        event: 'design.slot_assets_unlocked',
        gameId,
        ids: wanted,
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return 'unavailable';
    }
  };
}
