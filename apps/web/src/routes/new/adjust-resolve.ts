import { ApiError } from '../../lib/api/client';
import type { AdjustChoice, AdjustSelection } from './adjust-selection';

export type AdjustInventoryAsset = {
  id: string;
  packId: string;
  setIds: readonly string[];
};

/** More specific choices override their parent; conflicting set choices exclude an asset. */
export function resolveAdjustAssets(
  selection: AdjustSelection,
  assets: readonly AdjustInventoryAsset[],
): { want: string[]; avoid: string[] } {
  const inventory = new Map<string, { packId: string; setIds: Set<string> }>();
  for (const asset of assets) {
    const entry = inventory.get(asset.id) ?? { packId: asset.packId, setIds: new Set<string>() };
    for (const setId of asset.setIds) entry.setIds.add(setId);
    inventory.set(asset.id, entry);
  }
  const choices = { want: [] as string[], avoid: [] as string[] };
  for (const [id, asset] of inventory) {
    const setChoices = [...asset.setIds]
      .map((key) => selection.set[key])
      .filter((choice): choice is AdjustChoice => !!choice);
    const setChoice = setChoices.includes('avoid') ? 'avoid' : setChoices.includes('want') ? 'want' : undefined;
    const choice = selection.asset[id] ?? selection.pack[asset.packId] ?? setChoice;
    if (choice) choices[choice].push(id);
  }
  return { want: choices.want.sort(), avoid: choices.avoid.sort() };
}

export function resolveWantedAssets(selection: AdjustSelection, assets: readonly AdjustInventoryAsset[]): string[] {
  return resolveAdjustAssets(selection, assets).want;
}

/**
 * Sends a batch and returns the ids that were saved. The API refuses a whole batch when one asset has left the
 * catalogue, so this halves it until only that asset is left out.
 */
export async function sendKnownAssets(ids: string[], send: (ids: string[]) => Promise<unknown>): Promise<string[]> {
  try {
    await send(ids);
    return ids;
  } catch (error) {
    const refused = error instanceof ApiError && error.status === 400 && (error.body as { error?: unknown } | null);
    if (!refused || refused.error !== 'unknown_asset') throw error;
    if (ids.length === 1) return [];
    const middle = Math.floor(ids.length / 2);
    const saved = await sendKnownAssets(ids.slice(0, middle), send);
    return [...saved, ...(await sendKnownAssets(ids.slice(middle), send))];
  }
}
