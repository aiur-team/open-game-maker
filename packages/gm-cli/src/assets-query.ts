import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SearchQuery } from '@ogm/asset-cards';
import { familyFor, packOf, setFor } from '@ogm/asset-cards/catalogue-search';
import { canonicalStyleFamily, type Use } from '@ogm/contracts';
import { GENRES, MOODS, PACK_USE_TAGS, type Genre, type Mood } from '@ogm/contracts/vocabulary';

import { UsageError, type FlagSpec } from './command.js';

/** A compatibility set pinned by an old lock still constrains search after reclassification. */
function lockedStyleSet(pack: string | undefined, lockFamily: string) {
  if (!pack) return undefined;
  const set = setFor(pack);
  const family = canonicalStyleFamily(lockFamily);
  return set && (familyFor(pack) === family || set.legacy_families?.some((legacy) => legacy === family))
    ? set
    : undefined;
}

/** The game's style family and compatibility sets inferred from `./assets.lock.json`. */
export function lockContext(cwd: string): { family: string; sets: string[]; packs: string[] } | undefined {
  const file = join(cwd, 'assets.lock.json');
  if (!existsSync(file)) return undefined;
  let lock: { family?: unknown; assets?: unknown };
  try {
    lock = JSON.parse(readFileSync(file, 'utf8')) as { family?: unknown; assets?: unknown };
  } catch {
    throw new UsageError('assets.lock.json is not valid JSON', 'git diff assets.lock.json');
  }
  if (typeof lock.family !== 'string' || !lock.family) {
    throw new UsageError(
      'assets.lock.json has no style family',
      'set "family" in assets.lock.json (gm help assets search)',
    );
  }
  const sets = new Set<string>();
  const packs = new Set<string>();
  if (Array.isArray(lock.assets)) {
    for (const asset of lock.assets) {
      const id =
        typeof asset === 'object' && asset !== null && typeof (asset as { id?: unknown }).id === 'string'
          ? (asset as { id: string }).id
          : undefined;
      const pack = id ? packOf(id) : undefined;
      if (pack) packs.add(pack);
      const set = lockedStyleSet(pack, lock.family);
      if (set) sets.add(set.id);
    }
  }
  return { family: canonicalStyleFamily(lock.family), sets: [...sets], packs: [...packs] };
}

const USES: Use[] = [
  'in-game',
  'placeholder',
  'derive-layout',
  'style-reference',
  'vision-input',
  'edit-audio',
  'derive-audio',
];

export const FILTER_FLAGS: FlagSpec = {
  kind: { type: 'string', help: 'kind or kind/subkind (model/kit, audio/music/loop)' },
  family: { type: 'string', help: 'style family (chunky-low-poly)' },
  mood: {
    type: 'string',
    multiple: true,
    help: `mood the card must carry, repeat for all of them (${MOODS.join(', ')})`,
  },
  genre: { type: 'string', multiple: true, help: `genre, any of them (${GENRES.join(', ')})` },
  set: { type: 'string', help: 'exact curated compatibility set (smallscaleint)' },
  pov: { type: 'string', help: 'camera fit (iso, topdown, side, follow, fps, orbit)' },
  use: { type: 'string', default: 'in-game', help: `allowed use (${USES.join(', ')})` },
  'rig-id': { type: 'string', help: 'only cards on this rig or retargeting to it' },
  'same-rig-as': { type: 'string', help: 'only cards sharing or retargeting to the rig of this card id' },
  'include-draft': { type: 'boolean', default: false, help: 'also match draft cards of every kind' },
  'exclude-ai-generated': { type: 'boolean', default: false, help: 'hide assets marked as AI-generated' },
  generated: { type: 'boolean', default: false, help: 'only assets made by Game Maker' },
  tier: { type: 'number', help: 'library tier 1, 2 or 3' },
  directions: { type: 'number', help: 'exact facing count of a directional sprite (8)' },
  collection: { type: 'string', help: 'only this collection id' },
};

export const CATALOG_FILTER_FLAGS: FlagSpec = {
  pack: { type: 'string', help: 'catalogue pack id (ordinary catalogue search)' },
  style: { type: 'string', help: 'catalogue style family (ordinary catalogue search)' },
  license: { type: 'string', help: 'catalogue licence id (ordinary catalogue search)' },
  'ai-generated': { type: 'boolean', default: false, help: 'only AI-generated catalogue assets' },
  tag: { type: 'string', help: `catalogue use tag across styles (${PACK_USE_TAGS.map(({ id }) => id).join(', ')})` },
};

/** The `--tag` value, refusing a tag the curated vocabulary does not hold. */
export function catalogTag(flags: Record<string, unknown>, command: string): { tag?: string } {
  if (flags.tag === undefined) return {};
  if (!PACK_USE_TAGS.some(({ id }) => id === flags.tag))
    throw new UsageError(`unknown tag "${String(flags.tag)}"`, `gm ${command} --tag ${PACK_USE_TAGS[0].id}`);
  return { tag: flags.tag as string };
}

export const CARD_KIND_ALIASES: Record<string, { kind: string; subkind?: string }> = {
  animation: { kind: 'anim' },
  map: { kind: 'inspiration', subkind: 'map' },
  tile: { kind: 'sprite', subkind: 'tile' },
  sheet: { kind: 'sprite', subkind: 'sheet' },
  effect: { kind: 'vfx' },
  music: { kind: 'audio', subkind: 'music' },
  sfx: { kind: 'audio', subkind: 'sfx' },
  voice: { kind: 'audio', subkind: 'voice' },
  'ui-kit': { kind: 'ui' },
};

/** The values of a repeatable string flag, refusing a value the card schema could never hold. */
function vocabulary<T extends string>(name: string, values: unknown, allowed: readonly T[], command: string): T[] {
  const raw = values === undefined ? [] : Array.isArray(values) ? values : [values];
  return raw.map((value) => {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      throw new UsageError(
        `unknown ${name} "${String(value)}"`,
        `gm ${command} --${name} ${allowed.slice(0, 3).join(` --${name} `)} (gm assets facets lists what the cards carry)`,
      );
    }
    return value as T;
  });
}

/** Map the shared filter flags to a SearchQuery, refusing unknown uses, tiers and audio direction values. */
export function toQuery(name: string, words: string[], flags: Record<string, unknown>): SearchQuery {
  const use = flags.use as string;
  if (!USES.includes(use as Use)) throw new UsageError(`unknown use "${use}"`, `gm ${name} --use in-game`);
  const q: SearchQuery = {
    words,
    use: use as Use,
    includeDraft: flags['include-draft'] === true,
    excludeAiGenerated: flags['exclude-ai-generated'] === true,
    generated: flags.generated === true,
  };
  if (typeof flags.kind === 'string') {
    const [kind, ...sub] = flags.kind.split('/');
    q.kind = kind;
    if (sub.length > 0) q.subkind = sub.join('/');
  }
  if (flags.tier !== undefined) {
    if (![1, 2, 3].includes(flags.tier as number))
      throw new UsageError('--tier must be 1, 2 or 3', `gm ${name} --tier 1`);
    q.tier = flags.tier as number;
  }
  const moods: Mood[] = vocabulary('mood', flags.mood, MOODS, name);
  if (moods.length > 0) q.moods = moods;
  const genres: Genre[] = vocabulary('genre', flags.genre, GENRES, name);
  if (genres.length > 0) q.genres = genres;
  if (flags.directions !== undefined) {
    if (!Number.isInteger(flags.directions) || (flags.directions as number) < 1)
      throw new UsageError('--directions must be a positive whole number', `gm ${name} --directions 8`);
    q.directions = flags.directions as number;
  }
  if (typeof flags.family === 'string') q.family = canonicalStyleFamily(flags.family);
  if (typeof flags.set === 'string') q.set = flags.set;
  if (typeof flags.pov === 'string') q.pov = flags.pov;
  if (typeof flags['rig-id'] === 'string') q.rigId = flags['rig-id'];
  if (typeof flags['same-rig-as'] === 'string') q.sameRigAs = flags['same-rig-as'];
  if (typeof flags.collection === 'string') q.collection = flags.collection;
  return q;
}
