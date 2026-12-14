import type { AdjustChoice, AdjustSelection } from './adjust-selection';

export type AdjustInventoryAsset = {
  id: string;
  packId: string;
  setIds: readonly string[];
  kind?: string | null;
  title?: string;
  thumbnail?: string;
  usedInCount?: number;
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
