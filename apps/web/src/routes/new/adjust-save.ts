import { api } from '../../lib/api/client';
import { resolveAdjustAssets, sendKnownAssets, type AdjustInventoryAsset } from './adjust-resolve';
import type { AdjustSelection } from './adjust-selection';
import type { StyleChoice } from './catalog';
import { ATLAS_PACK, atlasGroupChoice, isAtlasAsset } from './adjust-atlas';

type AllowlistResponse = { assets: { id: string }[]; packRules?: { packs: { id: string }[]; excluded: string[] } };

export type AdjustSaveState = {
  baseline?: Set<string>;
  added: Set<string>;
  removed: Set<string>;
  pending: Set<string>;
  baselinePack?: boolean;
  baselineExcluded?: Set<string>;
  currentPack?: boolean;
  currentExcluded?: Set<string>;
  managedExclusions: Set<string>;
  packManaged: boolean;
  rulesPending: boolean;
};
export const emptyAdjustSaveState = (): AdjustSaveState => ({
  added: new Set(),
  removed: new Set(),
  pending: new Set(),
  managedExclusions: new Set(),
  packManaged: false,
  rulesPending: false,
});

/** Apply explicit choices in bounded batches. Each request is idempotent, so a failed save can be retried. */
export async function saveAdjustSelection(
  gameId: string,
  selection: AdjustSelection,
  inventory: readonly AdjustInventoryAsset[],
  request: typeof api = api,
  state: AdjustSaveState = emptyAdjustSaveState(),
  styles: readonly StyleChoice[] = [],
): Promise<void> {
  const choices = resolveAdjustAssets(selection, inventory);
  const atlasChoice = atlasGroupChoice(selection, styles);
  if (!state.baseline && !choices.want.length && !choices.avoid.length && !atlasChoice) return;
  const path = `/games/${encodeURIComponent(gameId)}/assets/allowlist`;
  if (!state.baseline) {
    const existing = await request<AllowlistResponse>(path);
    state.baseline = new Set(existing.assets.map(({ id }) => id));
    state.baselinePack = existing.packRules?.packs.some(({ id }) => id === ATLAS_PACK) ?? false;
    state.currentPack = state.baselinePack;
    state.baselineExcluded = new Set(existing.packRules?.excluded ?? []);
    state.currentExcluded = new Set(state.baselineExcluded);
  }
  const baseline = state.baseline;
  if (state.pending.size || state.rulesPending || state.packManaged || state.managedExclusions.size) {
    const current = await request<AllowlistResponse>(path);
    const present = new Set(current.assets.map(({ id }) => id));
    for (const id of state.pending) {
      if (!baseline.has(id) && present.has(id)) state.added.add(id);
      else state.added.delete(id);
      if (baseline.has(id) && !present.has(id)) state.removed.add(id);
      else state.removed.delete(id);
    }
    state.pending.clear();
    state.currentPack = current.packRules?.packs.some(({ id }) => id === ATLAS_PACK) ?? false;
    state.currentExcluded = new Set(current.packRules?.excluded ?? []);
    state.rulesPending = false;
  }
  const wanted = new Set(choices.want);
  const avoided = new Set(choices.avoid);
  if (atlasChoice === 'avoid')
    for (const id of [...baseline, ...state.added]) if (isAtlasAsset(id) && !wanted.has(id)) avoided.add(id);
  const removals = [...new Set([...avoided, ...[...state.added].filter((id) => !wanted.has(id))])];
  const additions = [...new Set([...choices.want, ...[...state.removed].filter((id) => !avoided.has(id))])];
  for (const [method, ids] of [
    ['DELETE', removals],
    ['POST', additions],
  ] as const) {
    for (let start = 0; start < ids.length; start += 100) {
      const batch = ids.slice(start, start + 100);
      for (const id of batch) state.pending.add(id);
      const atlasIds = batch.filter(isAtlasAsset);
      for (const id of atlasIds) state.managedExclusions.add(id);
      if (atlasIds.length) state.rulesPending = true;
      const saved = await sendKnownAssets(batch, (known) => request(path, { method, json: { ids: known } }));
      if (atlasIds.length) {
        const excluded = state.currentExcluded ?? new Set<string>();
        for (const id of atlasIds) {
          if (method === 'POST') excluded.delete(id);
          else excluded.add(id);
        }
        state.currentExcluded = excluded;
        state.rulesPending = false;
      }
      for (const id of saved) {
        state.pending.delete(id);
        if (method === 'POST') {
          if (baseline.has(id)) state.removed.delete(id);
          else state.added.add(id);
        } else {
          if (baseline.has(id)) state.removed.add(id);
          state.added.delete(id);
        }
      }
    }
  }
  if (atlasChoice) state.packManaged = true;
  const desiredPack = atlasChoice ? atlasChoice === 'want' : (state.baselinePack ?? false);
  const desiredExcluded = new Set(state.currentExcluded);
  const overrides = Object.entries(selection.asset).filter(([id]) => isAtlasAsset(id) && !state.pending.has(id));
  for (const [id] of overrides) state.managedExclusions.add(id);
  for (const id of state.managedExclusions) {
    const selected = selection.asset[id];
    const shouldExclude = selected ? selected === 'avoid' : (state.baselineExcluded?.has(id) ?? false);
    if (shouldExclude) desiredExcluded.add(id);
    else desiredExcluded.delete(id);
  }
  const currentExcluded = state.currentExcluded ?? new Set<string>();
  const exclusions = [
    ...new Set(
      [...desiredExcluded]
        .filter((id) => !currentExcluded.has(id))
        .concat(overrides.filter(([, choice]) => choice === 'avoid').map(([id]) => id)),
    ),
  ];
  const restore = [
    ...new Set(
      [...currentExcluded]
        .filter((id) => !desiredExcluded.has(id))
        .concat(overrides.filter(([, choice]) => choice === 'want').map(([id]) => id)),
    ),
  ];
  const packAdditions =
    atlasChoice === 'want' || (state.packManaged && desiredPack && !state.currentPack) ? [ATLAS_PACK] : [];
  const packRemovals =
    atlasChoice === 'avoid' || (state.packManaged && !desiredPack && state.currentPack) ? [ATLAS_PACK] : [];
  for (let i = 0; i < Math.max(1, Math.ceil(exclusions.length / 100), Math.ceil(restore.length / 100)); i++) {
    const add = exclusions.slice(i * 100, (i + 1) * 100);
    const remove = restore.slice(i * 100, (i + 1) * 100);
    if (!add.length && !remove.length && (i > 0 || (!packAdditions.length && !packRemovals.length))) continue;
    state.rulesPending = true;
    await request(`${path}/rules`, {
      method: 'PATCH',
      json: {
        packAdditions: i ? [] : packAdditions,
        packRemovals: i ? [] : packRemovals,
        exclusions: add,
        restore: remove,
      },
    });
    state.currentPack = desiredPack;
    for (const id of add) currentExcluded.add(id);
    for (const id of remove) currentExcluded.delete(id);
    state.currentExcluded = currentExcluded;
    state.rulesPending = false;
  }
}
