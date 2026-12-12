import {
  isGamePack,
  packCameras,
  packOf,
  packSettings,
  setFor,
  type CardIndex,
  type ResolvedCard,
} from '@ogm/asset-cards';
import { printJson } from '../context.js';
import type { GmContext } from '../command.js';
import { packDiscoveryStyle } from './pack-metadata.js';

/** Escape terminal control and formatting characters in untrusted card text. */
export function terminalText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);
}

/** Keep structured JSON values intact while escaping terminal controls on the wire. */
export function printSafeJson(ctx: GmContext, value: object): void {
  printJson(
    {
      ...ctx,
      out: (line) =>
        ctx.out(
          line.replace(/[\p{Cc}\p{Cf}]/gu, (character) =>
            character
              .split('')
              .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
              .join(''),
          ),
        ),
    },
    value,
  );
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
          packDiscoveryStyle(card) === style ||
          card.describe?.set === style ||
          setFor(pack)?.id === style ||
          (style === 'smallscaleint-isometric' && setFor(pack)?.id === 'smallscaleint'))
      );
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
