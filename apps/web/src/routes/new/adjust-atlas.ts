import type { StyleChoice } from './catalog';
import type { AdjustChoice, AdjustSelection } from './adjust-selection';

export const ATLAS_PACK = 'angais-pixel-art-atlas';
const ATLAS_PREFIX = `t1:${ATLAS_PACK}/sprites/`;

/** A pack choice wins over set choices; among conflicting sets, avoidance wins. */
export function atlasGroupChoice(selection: AdjustSelection, styles: readonly StyleChoice[]): AdjustChoice | undefined {
  const sets = styles.filter((style) => style.packs.some((pack) => pack.id === ATLAS_PACK));
  const choices = sets.map(({ id }) => selection.set[id]);
  return (
    selection.pack[ATLAS_PACK] ?? (choices.includes('avoid') ? 'avoid' : choices.includes('want') ? 'want' : undefined)
  );
}

export function isAtlasAsset(id: string): boolean {
  return id.startsWith(ATLAS_PREFIX) && id.endsWith('@1.4m');
}
