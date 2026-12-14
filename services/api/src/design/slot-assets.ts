import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { libraryLockEntry } from '@ogm/asset-cards/lock-entry';
import { SLOT_MUSIC_PHASE, type ControlDecl, type DesignDoc, type EditorCommand, type Patch } from '@ogm/contracts';
import type { LockEntry } from '@ogm/contracts/assets';
import { apply, canonical } from '@ogm/design-log';

import type { LogLine } from '../app/types.js';
import type { CommitClient } from '../releases/commit-client.js';

/** Reports whether every selected catalogue asset was locked; never throws. */
export type SlotAssetLocker = (gameId: string, ids: readonly string[]) => Promise<'locked' | 'refused' | 'unavailable'>;

/** Catalogue ids the commands set into `asset` controls. A `t3:` id is the game's own file, already in its lock. */
export function slotAssetIds(controls: readonly ControlDecl[], commands: readonly EditorCommand[]): string[] {
  const assetControls = new Set(controls.filter((control) => control.widget.kind === 'asset').map(({ id }) => id));
  const ids = commands.flatMap((command) => {
    if (command.op !== 'set' || !assetControls.has(command.control)) return [];
    const value = command.value as { id?: unknown };
    return typeof value?.id === 'string' && !value.id.startsWith('t3:') ? [value.id] : [];
  });
  return [...new Set(ids)];
}

export type AssetSlot = { control: ControlDecl; target: string };

export function rawSlotValue(doc: DesignDoc, slot: AssetSlot): unknown {
  return slot.target === 'global' ? doc.globals[slot.control.id] : doc.entities[slot.target]?.props?.[slot.control.id];
}

export function sameSlotValue(left: unknown, right: unknown): boolean {
  return left === undefined ? right === undefined : right !== undefined && canonical(left) === canonical(right);
}

/** Find asset selections introduced by the forward patches, including ancestor replacements and entity creation. */
export function patchedSlotAssets(
  controls: readonly ControlDecl[],
  before: DesignDoc,
  patches: readonly Patch[],
): { doc: DesignDoc; changed: AssetSlot[] } {
  const after = apply(before, patches);
  const changed: AssetSlot[] = [];
  const check = (slot: AssetSlot) => {
    const previous = rawSlotValue(before, slot);
    const next = rawSlotValue(after, slot);
    if (sameSlotValue(previous, next)) return;
    changed.push(slot);
  };
  for (const control of controls) {
    if (control.widget.kind !== 'asset') continue;
    if (control.scope === 'global') {
      check({ control, target: 'global' });
      continue;
    }
    for (const id of Object.keys(after.entities)) {
      check({ control, target: id });
    }
  }
  return { doc: after, changed };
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
    if (wanted.length > 20) {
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
        return result.verdict.reasons.some(
          (reason) =>
            reason.detail.startsWith('gate error:') ||
            reason.detail === 'blocklist unavailable' ||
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
