import { useMemo } from 'react';

import { sceneItemAsset, type EditorCategory, type EditorIcon } from '@ogm/contracts/browser';

import type { AssetBrowserItem } from '../../../components/glass';
import type { Enemy } from '../arena';
import { blockPicture } from '../map/block-picture';
import { useSide } from '../map/use-pack';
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
  /** What a map draws of it: the approved asset, or the one the item names. */
  art?: string;
  /** The catalogue asset it looks like. A thing with a picture of its own looks like none. */
  look?: string;
  /** What it is in the chat, with its picture. */
  attachment: AssetBrowserItem;
};

/** What a scene keeps of a card: what it looks like, or its name where it has no picture and never had one. */
export const sceneAsset = ({ art, asset, item }: PlaceCard): string | undefined =>
  art ?? (asset === undefined ? sceneItemAsset(item.id) : undefined);

export type Item = NonNullable<AssetsChip['items']>[number];

/** The game's own thing in the chat, by where the game declares it: several can have the same picture. */
export function itemAttachment(
  category: string,
  chip: string,
  { id, label, asset, thumbnail, block }: Item,
  pictures: Readonly<Record<string, AssetBrowserItem>>,
  side = false,
): AssetBrowserItem {
  const own = thumbnail ?? (asset === undefined && block ? blockPicture(block, side) : undefined);
  const picture = own ? { image: own } : asset === undefined ? {} : pictures[asset];
  return { ...picture, id: `${category}/${chip}/${id}`, name: label };
}

/** A chip's cards: the game's own items, then the approved assets that picture none of them. */
export function usePlaceCards(
  category: EditorCategory,
  chip: AssetsChip,
  pictures: Readonly<Record<string, AssetBrowserItem>>,
  assets: readonly AssetBrowserItem[],
  words: string,
): readonly PlaceCard[] {
  const side = useSide();
  return useMemo(() => {
    const icon = chip.icon ?? category.icon;
    const own = (chip.items ?? []).map((item): PlaceCard => {
      const { id, label, asset: art, data, thumbnail } = item;
      const attachment = itemAttachment(category.id, chip.id, item, pictures, side);
      const look = thumbnail || art === undefined ? undefined : (pictures[art]?.id ?? art);
      return { id, label, chip, icon, item: { id, label, data }, art, look, attachment };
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
          const item = { id: chip.id, label };
          return { id, label, chip, icon, item, asset: id, art: id, look: id, attachment: asset };
        }),
    ];
  }, [category, chip, pictures, assets, words, side]);
}
