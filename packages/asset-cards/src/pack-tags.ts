import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { PACK_USE_TAGS, type PackUseTag } from '@ogm/contracts';

const tagIds = PACK_USE_TAGS.map(({ id }) => id) as [PackUseTag, ...PackUseTag[]];

/** `data/pack-tags.json`: each cross-style use tag and the packs curation gave it (#1540). */
export const PackTagsSchema = z.partialRecord(
  z.enum(tagIds),
  z
    .array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/))
    .min(1)
    .refine((packs) => new Set(packs).size === packs.length, { message: 'a tag lists a pack more than once' }),
);
export type PackTags = z.infer<typeof PackTagsSchema>;

export const PACK_TAGS_PATH = fileURLToPath(new URL('../data/pack-tags.json', import.meta.url));

let cached: PackTags | undefined;

/** The curated tag file, validated (throws on a malformed file). */
export function loadPackTags(): PackTags {
  cached ??= PackTagsSchema.parse(JSON.parse(readFileSync(PACK_TAGS_PATH, 'utf8')));
  return cached;
}

/** The use tags curation gave a pack, in vocabulary order. */
export function tagsOfPack(packId: string, tags: PackTags = loadPackTags()): PackUseTag[] {
  return tagIds.filter((tag) => tags[tag]?.includes(packId));
}
