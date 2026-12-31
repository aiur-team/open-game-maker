import { readFileSync } from 'node:fs';

import type { CatalogAsset } from './catalog.js';

type VfxGroup = { id: string; label: string };
type VfxPack = { match?: string; group?: string };

/**
 * The checked list of effect packs. A card's kind cannot tell: most effects are filed as plain sprites, and the `fx`
 * subkind also covers slash keys and tile shadows (#3931).
 */
const VFX = JSON.parse(readFileSync(new URL('../data/vfx.v1.json', import.meta.url), 'utf8')) as {
  groups: (VfxGroup & { words?: string })[];
  packs: Record<string, VfxPack>;
};
const groups = VFX.groups.map(({ id, label, words }) => ({ id, label, words: words ? new RegExp(words) : undefined }));
const groupById = new Map(groups.map((group) => [group.id, group]));
const packs = new Map(
  Object.entries(VFX.packs).map(([id, { match, group }]) => [
    id,
    { match: match ? new RegExp(match) : undefined, group: group ? groupById.get(group) : undefined },
  ]),
);
const fallback = groupById.get('magic')!;

/** In the order they are offered. */
export const VFX_GROUP_IDS: readonly string[] = [...VFX.groups.slice(1).map(({ id }) => id), 'libraries'];

const words = (text: string) =>
  text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');

/** Whether every asset of a pack is an effect, so nothing of it is left under Visual. */
export function isVfxPack(id: string): boolean {
  const pack = packs.get(id);
  return !!pack && !pack.match;
}

/** What an effect does, or nothing for an asset that is not one. */
export function vfxGroup(asset: Pick<CatalogAsset, 'id' | 'title' | 'kind' | 'pack'>): VfxGroup | undefined {
  const pack = packs.get(asset.pack.id);
  if (!pack) return;
  const file = asset.id.slice(asset.id.indexOf('/') + 1).replace(/^sequences\/|@[^@]*$/g, '');
  const title = words(asset.title);
  const name = asset.kind === 'tool' ? file : `${words(file)} ${title}`;
  if (pack.match && !pack.match.test(name)) return;
  // The title speaks first; the folder names only when the title says nothing.
  return (
    pack.group ?? [title, name].flatMap((text) => groups.find(({ words }) => words?.test(text)) ?? [])[0] ?? fallback
  );
}
