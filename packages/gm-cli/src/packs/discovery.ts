import {
  isGamePack,
  packCameras,
  packOf,
  packSettings,
  setFor,
  type CardIndex,
  type ResolvedCard,
} from '@ogm/asset-cards';

/** Escape terminal control and formatting characters in untrusted card text. */
export function terminalText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);
}

export type PackFilters = { camera?: string; setting?: string; style?: string };

export function discoverPacks(index: CardIndex, filters: PackFilters): ResolvedCard[] {
  return Object.values(index.collections)
    .filter((card) => {
      const pack = packOf(card.id);
      if (!pack || !isGamePack(card)) return false;
      const style = filters.style;
      return (
        (!filters.camera || packCameras(card)?.includes(filters.camera)) &&
        (!filters.setting || packSettings(card)?.includes(filters.setting)) &&
        (!style ||
          card.style_family === style ||
          card.describe?.set === style ||
          setFor(pack)?.id === style ||
          (style === 'smallscaleint-isometric' && setFor(pack)?.id === 'smallscaleint'))
      );
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
