import { useMemo } from 'react';

import type { EditorCategory, EditorIcon } from '@ogm/contracts/browser';

import type { AssetBrowserItem } from '../../../components/glass';
import type { Enemy } from '../arena';
import type { AssetsChip } from './approved-assets';

/** A card that can be placed: one of the game's own things, or an approved asset. */
export type PlaceCard = {
  /** The item's id, or the asset's. */
  id: string;
  label: string;
  /** The chip it is under. */
  chip: string;
  /** Stands in for a picture. */
  icon: EditorIcon;
  /** What the game places: its own item, or for an approved asset the chip. */
  item: Enemy;
  /** The approved asset to place. An item's own picture is not one: the game knows its things by their ids. */
  asset?: string;
  /** What it is in the chat, with its picture. */
  attachment: AssetBrowserItem;
};

/** A chip's cards: the game's own items, then the approved assets that picture none of them. */
export function usePlaceCards(
  category: EditorCategory,
  { id: chip, icon: chipIcon, items }: AssetsChip,
  pictures: Readonly<Record<string, AssetBrowserItem>>,
  assets: readonly AssetBrowserItem[],
  words: string,
): readonly PlaceCard[] {
  const icon = chipIcon ?? category.icon;
  return useMemo(() => {
    const own = (items ?? []).map(({ id, label, asset, data }): PlaceCard => {
      const picture = asset === undefined ? undefined : pictures[asset];
      const attachment = { ...picture, id: asset ?? `${category.id}/${chip}/${id}`, name: label };
      return { id, label, chip, icon, item: { id, label, data }, attachment };
    });
    const pictured = new Set(items?.map(({ asset }) => asset));
    const search = words.toLowerCase();
    return [
      // The catalogue has searched its own assets already.
      ...own.filter(({ label, item, attachment }) =>
        [label, item.id, attachment.id].some((text) => text.toLowerCase().includes(search)),
      ),
      ...assets
        .filter(({ id }) => !pictured.has(id))
        .map((asset): PlaceCard => {
          const { id, name: label } = asset;
          return { id, label, chip, icon, item: { id: chip, label }, asset: id, attachment: asset };
        }),
    ];
  }, [category.id, chip, icon, items, pictures, assets, words]);
}
