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
  chip: AssetsChip;
  /** Stands in for a picture. */
  icon: EditorIcon;
  /** What the game places: its own item, or for an approved asset the chip. */
  item: Enemy;
  /** The approved asset to place. An item's own picture is not one: the game knows its things by their ids. */
  asset?: string;
  /** The catalogue asset it looks like: the approved one, or the one that pictures the item. */
  art?: string;
  /** What it is in the chat, with its picture. */
  attachment: AssetBrowserItem;
};

export type Item = NonNullable<AssetsChip['items']>[number];

/** The game's own thing in the chat, by where the game declares it: several can have the same picture. */
export function itemAttachment(
  category: string,
  chip: string,
  { id, label, asset }: Item,
  pictures: Readonly<Record<string, AssetBrowserItem>>,
): AssetBrowserItem {
  return { ...(asset === undefined ? {} : pictures[asset]), id: `${category}/${chip}/${id}`, name: label };
}

/** A chip's cards: the game's own items, then the approved assets that picture none of them. */
export function usePlaceCards(
  category: EditorCategory,
  chip: AssetsChip,
  pictures: Readonly<Record<string, AssetBrowserItem>>,
  assets: readonly AssetBrowserItem[],
  words: string,
): readonly PlaceCard[] {
  return useMemo(() => {
    const icon = chip.icon ?? category.icon;
    const own = (chip.items ?? []).map((item): PlaceCard => {
      const { id, label, asset: art, data } = item;
      const attachment = itemAttachment(category.id, chip.id, item, pictures);
      return { id, label, chip, icon, item: { id, label, data }, art, attachment };
    });
    const pictured = new Set(own.map(({ art }) => art));
    const search = words.toLowerCase();
    // The catalogue has searched its own assets already, by more than their names.
    const found = new Set<string | undefined>(assets.map(({ id }) => id));
    return [
      ...own.filter(
        ({ id, label, art }) => found.has(art) || [id, label, art].some((text) => text?.toLowerCase().includes(search)),
      ),
      ...assets
        .filter(({ id }) => !pictured.has(id))
        .map((asset): PlaceCard => {
          const { id, name: label } = asset;
          return { id, label, chip, icon, item: { id: chip.id, label }, asset: id, art: id, attachment: asset };
        }),
    ];
  }, [category, chip, pictures, assets, words]);
}
