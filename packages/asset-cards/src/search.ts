import { canonicalStyleFamily, type AssetCard } from '@ogm/contracts';

import { cardStyleFamily, inFamily, loadFamilies, packOf, setFor } from './families.js';
import { sourceFileKind } from './catalog-kind.js';
import type { CatalogHit } from './catalog-snapshot.js';
import type { CardIndex, ResolvedCard, SearchQuery } from './types.js';

type Status = AssetCard['status'];

const STATUS_RANK: Record<Status, number> = {
  reviewed: 4,
  tagged: 3,
  measured: 2,
  draft: 1,
  quarantined: 0,
  rejected: 0,
};
const TAGGED: Status[] = ['tagged', 'reviewed'];
const AUDIO_SEARCHABLE: Status[] = ['measured', 'tagged', 'reviewed'];
const MEASURED: Status[] = ['measured', 'tagged', 'reviewed'];
const SOURCE_ALIASES = { 'ui-kit': 'ui', effect: 'vfx', map: 'inspiration' } as const;
const BIDI_CONTROLS = new Set([
  0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);
// E05-3: models and sprites have no tagging pass yet, so their drafts are searchable by default.
const UNTAGGED_OK: Status[] = ['draft', 'measured', 'tagged', 'reviewed'];

/** C3 §10 status defaults per kind; `--include-draft` adds `draft` everywhere. Quarantined and rejected never pass. */
export function statusAllowed(kind: string | undefined, status: Status, includeDraft = false): boolean {
  if (includeDraft && status === 'draft') return true;
  if (kind === 'model' || kind === 'sprite') return UNTAGGED_OK.includes(status);
  if (kind === 'audio') return AUDIO_SEARCHABLE.includes(status);
  if (kind === 'inspiration') return TAGGED.includes(status);
  return MEASURED.includes(status);
}

/** Top-level kinds a card covers: its own, or for a collection the kinds it counts. */
export function kindsOf(card: AssetCard): string[] {
  if (card.card_type === 'asset') return card.kind ? [card.kind] : [];
  const counts = card.collection_info?.counts ?? {};
  return [...new Set(Object.keys(counts).map((key) => key.split('/')[0]))];
}

function tierOf(id: string): number | undefined {
  const match = /^t(\d):/.exec(id);
  return match ? Number(match[1]) : undefined;
}

function normalize(word: string): string {
  const lowered = word.toLowerCase();
  return lowered.length > 3 && lowered.endsWith('s') ? lowered.slice(0, -1) : lowered;
}

/** A tool card's searchable facts (#1617): `gm assets search snow` must reach a tool whose capability is weather.snow. */
export function toolWords(card: AssetCard): string[] {
  const tool = card.tool;
  if (!tool) return [];
  return [
    ...tool.capabilities,
    ...(tool.runtime ?? []),
    ...(tool.styles ?? []),
    ...(tool.packs ?? []),
    tool.integration?.npm ?? '',
    tool.note ?? '',
  ].filter(Boolean);
}

/** Multiple declared tool styles are alternatives; an `any` lock also keeps scalar `any` matches. */
export function toolFitsFamily(
  styles: readonly string[] | null | undefined,
  family: string | undefined,
  scalarStyle: string | null | undefined,
): boolean {
  if (!family) return true;
  if (styles === null) return false;
  return (
    !styles?.length ||
    styles.includes('any') ||
    styles.some((style) => canonicalStyleFamily(style) === canonicalStyleFamily(family)) ||
    (family === 'any' && scalarStyle === 'any')
  );
}

function tokens(text: string | undefined): string[] {
  return (text ?? '')
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map(normalize);
}

/**
 * Weighted fields: title 3, objects 2, moods 2, everything else 1.
 *
 * Moods are their own field rather than one more line of prose: a card tagged `epic` outranks a card whose description
 * only happens to contain the word, which is what "rank by mood" has to mean for the audio direction query.
 */
function fieldsOf(card: ResolvedCard): [number, string[]][] {
  const describe = card.describe ?? {};
  const rest = [
    describe.description,
    ...(describe.keywords ?? []),
    ...(describe.hints ?? []),
    ...(describe.roles ?? []),
    ...(describe.genre ?? []),
    ...(describe.instruments ?? []),
    describe.world,
    ...(card.resolved.environments ?? []),
    ...(card.resolved.settings ?? []),
    card.kind,
    card.subkind,
    card.id,
    ...(card.source?.files ?? []).map((file) => file.path),
    ...(card.sprite?.animations ?? []).map((animation) => animation.name),
    ...(card.rig?.clips ?? []).flatMap((clip) => [clip.name, clip.canonical]),
    ...(card.anim?.clips ?? []).flatMap((clip) => [clip.name, clip.canonical]),
    ...toolWords(card),
  ];
  return [
    [3, tokens(card.title)],
    [2, (describe.objects ?? []).flatMap(tokens)],
    [2, (describe.moods ?? []).flatMap(tokens)],
    [1, rest.flatMap((value) => tokens(value))],
  ];
}

/**
 * 0 when any word is missing (AND match), else the sum of weighted hits. Query words split like titles do,
 * so `Rig_Medium` needs both `rig` and `medium`.
 */
export function score(card: ResolvedCard, words: string[]): number {
  return scoreFields(fieldsOf(card), words.flatMap(tokens));
}

function scoreFields(fields: [number, string[]][], queryTokens: string[]): number {
  if (queryTokens.length === 0) return 0;
  let total = 0;
  for (const word of queryTokens) {
    const hits = fields.reduce(
      (sum, [weight, list]) => sum + weight * list.filter((token) => token === word).length,
      0,
    );
    if (hits === 0) return 0;
    total += hits;
  }
  return total;
}

/** A model's own and retarget rigs, or the rig a standalone animation targets. */
function rigIdsOf(card: ResolvedCard): string[] {
  const targetRigId = card.kind === 'anim' ? card.anim?.target_rig_id : undefined;
  if (targetRigId) return [targetRigId];
  return [card.rig?.rig_id, card.rig?.retarget_rig_id].filter((id): id is string => Boolean(id));
}

function collectionOf(index: CardIndex, card: ResolvedCard): ResolvedCard | undefined {
  return card.card_type === 'asset' && card.collection ? index.collections[card.collection] : undefined;
}

/** Source-only cards retain the catalogue's filename-derived filters. */
function sourceKind(card: ResolvedCard) {
  if (card.provenance?.['*']?.tool !== 'limezu-source-cards@0.1') return undefined;
  const primary = card.source?.files.find((file) => file.role === 'primary');
  return primary && sourceFileKind(primary.path, { id: packOf(card.id) ?? '' });
}

function searchSubkind(card: ResolvedCard): string | undefined {
  const kind = sourceKind(card);
  return kind === 'tile' || kind === 'sheet' || kind === 'map' ? kind : card.subkind;
}

/** Every filter except text: rights, status, kind and the explicit flags. */
export function passes(index: CardIndex, card: ResolvedCard, q: SearchQuery): boolean {
  const use = q.use ?? 'in-game';
  if (card.status === 'quarantined' || card.status === 'rejected') return false;
  if (collectionOf(index, card)?.status === 'quarantined') return false;
  if (q.excludeAiGenerated && card.generation?.method === 'ai') return false;
  if (q.generated && !card.generated) return false;
  if (!card.resolved.rights.uses.includes(use)) return false;
  const source = sourceKind(card);
  if ((use === 'in-game' || use === 'placeholder') && (kindsOf(card).includes('inspiration') || source === 'map'))
    return false;

  const kinds = kindsOf(card);
  const alias = source && source in SOURCE_ALIASES ? SOURCE_ALIASES[source as keyof typeof SOURCE_ALIASES] : undefined;
  const candidates = q.kind
    ? kinds.filter((kind) => (kind === q.kind && !alias) || (q.kind === alias && kind === 'sprite'))
    : kinds.length > 0
      ? kinds
      : [undefined];
  if (candidates.length === 0) return false;
  if (!candidates.some((kind) => statusAllowed(kind, card.status, q.includeDraft))) return false;
  if (
    q.subkind &&
    card.card_type === 'asset' &&
    searchSubkind(card) !== q.subkind &&
    !searchSubkind(card)?.startsWith(`${q.subkind}/`)
  )
    return false;

  const tool = card.card_type === 'asset' && card.kind === 'tool';
  const toolStyles: readonly string[] | undefined = tool ? card.tool?.styles : undefined;
  const pack = packOf(card.id);
  const style = cardStyleFamily(card);
  const wantedFamily = q.family && canonicalStyleFamily(q.family);
  if (
    wantedFamily &&
    canonicalStyleFamily(style ?? '') !== wantedFamily &&
    !toolStyles?.some((tag) => canonicalStyleFamily(tag) === wantedFamily)
  )
    return false;
  if (q.moods?.length) {
    // The generated card type gives these fields as fixed-length tuple unions, so compare as plain string lists.
    const moods: readonly string[] = card.describe?.moods ?? [];
    if (!q.moods.every((mood) => moods.includes(mood))) return false;
  }
  if (q.genres?.length) {
    const genres: readonly string[] = card.describe?.genre ?? [];
    if (!q.genres.some((genre) => genres.includes(genre))) return false;
  }
  const needsSet = q.set !== undefined || Boolean(q.gameSets?.length);
  const set = (needsSet && pack ? setFor(pack)?.id : undefined) ?? (card.generated ? card.resolved.set : undefined);
  if (q.set !== undefined) {
    if (set !== q.set) return false;
  }
  if (
    q.gameFamily &&
    !(tool
      ? toolFitsFamily(toolStyles, q.gameFamily, card.resolved.style_family)
      : inFamily(
          card,
          q.gameFamily,
          Boolean((pack && q.gamePacks?.includes(pack)) || (set && q.gameSets?.includes(set))),
        ) ||
        (q.gameFamily === 'isometric-2d' &&
          !card.resolved.style_family &&
          card.collection &&
          index.collections[card.collection]?.collection_info?.drawn_view === 'iso'))
  )
    return false;
  if (q.gameSets?.length && card.resolved.style_family !== 'any' && !tool) {
    if ((!set || !q.gameSets.includes(set)) && (!pack || !q.gamePacks?.includes(pack))) return false;
  }
  if (q.pov && !(card.resolved.pov_fit ?? []).includes(q.pov)) return false;
  if (q.directions !== undefined && (card.sprite?.directions?.length ?? 0) !== q.directions) return false;
  if (q.tier !== undefined && tierOf(card.id) !== q.tier) return false;
  if (q.collection && card.id !== q.collection && card.collection !== q.collection) return false;
  if (q.rigId && !rigIdsOf(card).includes(q.rigId)) return false;
  if (q.sameRigAs) {
    const candidateRigs = rigIdsOf(card);
    if (candidateRigs.length === 0) return false;
    const reference = index.cards.find((other) => other.id === q.sameRigAs);
    const wanted = reference ? rigIdsOf(reference) : [];
    if (!candidateRigs.some((id) => wanted.includes(id))) return false;
  }
  return true;
}

/** Whether every query word is in the card's name (title, objects, roles or id), not only its files or clips. */
function names(card: ResolvedCard, words: string[]): boolean {
  const describe = card.describe ?? {};
  const name = new Set(
    [card.title, card.id, ...(describe.objects ?? []), ...(describe.roles ?? [])].flatMap((value) => tokens(value)),
  );
  const queryTokens = words.flatMap(tokens);
  return queryTokens.length > 0 && queryTokens.every((token) => name.has(token));
}

/**
 * Characters the query names outrank props and tiles that share the word: animated model characters (their own
 * clips, or a rig a clip library targets) first, then other characters and creatures. A match on animation or
 * file names alone ("walk") earns no tier, and clip libraries get none: `Ranged_Bow_Draw` would outrank bows.
 */
function characterTier(card: ResolvedCard, words: string[], animatedRigs: Set<string>): number {
  if (card.card_type !== 'asset' || (card.subkind !== 'character' && card.subkind !== 'creature')) return 0;
  if (!names(card, words)) return 0;
  const animated = (card.rig?.clips ?? []).length > 0 || rigIdsOf(card).some((id) => animatedRigs.has(id));
  return card.kind === 'model' && animated ? 2 : 1;
}

/** Shared relevance components for callers that page results from more than one source. */
export type PreparedSearchRank = {
  tier: number;
  names: Set<string>;
  /** Each field's tokens in one string with a space on both sides, so a whole word is found without splitting it. */
  fields: [number, string][];
  collection: number;
  status: number;
};

export function prepareSearchRank(card: ResolvedCard, animatedRigs: Set<string>): PreparedSearchRank {
  const describe = card.describe ?? {};
  const character = card.card_type === 'asset' && (card.subkind === 'character' || card.subkind === 'creature');
  const names = new Set(
    character ? [card.title, card.id, ...(describe.objects ?? []), ...(describe.roles ?? [])].flatMap(tokens) : [],
  );
  const animated = (card.rig?.clips ?? []).length > 0 || rigIdsOf(card).some((id) => animatedRigs.has(id));
  return {
    tier: character ? (card.kind === 'model' && animated ? 2 : 1) : 0,
    names,
    fields: fieldsOf(card).map(([weight, list]) => [weight, ` ${list.join(' ')} `]),
    collection: Number(card.card_type === 'collection'),
    status: STATUS_RANK[card.status],
  };
}

/** What a thing is comes last in its name ("Fir Tree 01a"), before numbers and variant letters. */
export function namesThing(title: string, queryTokens: string[]): boolean {
  const thing = title
    .split(' ')
    .filter((word) => word.length > 2 && !/^[0-9]+$/.test(word))
    .at(-1);
  return thing !== undefined && queryTokens.includes(thing);
}

/**
 * How well a name fits the words. A word counts once per field, however many files repeat it. Found only in files, clips
 * or prose it counts 1, and less when only the pack's own name brings it along ("Small Swords" on an archer).
 */
export function wordRank(
  fields: readonly [number, string][],
  character: { tier: number; names: string } | undefined,
  queryTokens: string[],
  packText: string,
): { tier: number; score: number } {
  let score = 0;
  let named = character !== undefined && queryTokens.length > 0;
  for (const word of queryTokens) {
    const token = ` ${word} `;
    let hits = 0;
    for (const [weight, text] of fields) if (weight > 1 && text.includes(token)) hits += weight;
    const packOnly = hits === 0 && packText.includes(token);
    score += packOnly ? 0.5 : hits + 1;
    named &&= !packOnly && character!.names.includes(token);
  }
  if (score > 0 && namesThing(fields[0]?.[1] ?? '', queryTokens)) score += 1;
  return { tier: named ? character!.tier : 0, score };
}

export function preparedSearchRank(prepared: PreparedSearchRank, words: string[], packText: string) {
  const character = prepared.tier ? { tier: prepared.tier, names: ` ${[...prepared.names].join(' ')} ` } : undefined;
  return {
    ...wordRank(prepared.fields, character, words.flatMap(tokens), packText),
    collection: prepared.collection,
    status: prepared.status,
  };
}

/**
 * Interleave each run of equally ranked results by pack, keeping each pack's own order. Ties used to fall back to id
 * order, so one pack (the alphabetically first) filled the first page for every broad word: `tree --set
 * smallscaleint` showed ten desert tiles and no rural ones (core #1665). Better-ranked results still come first.
 */
export function spreadTies<T>(sorted: readonly T[], same: (a: T, b: T) => boolean, pack: (item: T) => string): T[] {
  const out: T[] = [];
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && same(sorted[end - 1]!, sorted[end]!)) end += 1;
    const queues = new Map<string, T[]>();
    for (let at = start; at < end; at += 1) {
      const item = sorted[at]!;
      const key = pack(item);
      const queue = queues.get(key);
      if (queue) queue.push(item);
      else queues.set(key, [item]);
    }
    const lists = [...queues.values()];
    for (let round = 0; out.length < end; round += 1) {
      for (const list of lists) if (round < list.length) out.push(list[round]!);
    }
    start = end;
  }
  return out;
}

export function search(index: CardIndex, q: SearchQuery): ResolvedCard[] {
  loadFamilies();
  const words = q.words ?? [];
  // The local audio tagger orders moods by model lift. Other card authors do not promise an order.
  const moodRank = (card: ResolvedCard): number => {
    if (!q.moods?.length) return 0;
    const provenance = card.provenance?.['describe.moods'] ?? card.provenance?.describe;
    if (provenance?.by !== 'model' || provenance.tool !== 'build_audio_cards@0.1') return q.moods.length;
    const moods: readonly string[] = card.describe?.moods ?? [];
    return q.moods.reduce((rank, mood) => rank + 1 / (moods.indexOf(mood) + 1), 0);
  };
  const animatedRigs = new Set(
    index.cards.flatMap((card) => (card.card_type === 'asset' && card.anim ? [card.anim.target_rig_id] : [])),
  );
  const scored = index.cards
    .filter((card) => passes(index, card, q))
    .map((card) => ({ card, score: words.length > 0 ? score(card, words) : 0 }))
    .filter(({ score: value }) => words.length === 0 || value > 0)
    .map((row) => ({ ...row, tier: words.length > 0 ? characterTier(row.card, words, animatedRigs) : 0 }));
  const rank = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    b.tier - a.tier ||
    b.score - a.score ||
    Number(a.card.card_type === 'collection') - Number(b.card.card_type === 'collection') ||
    STATUS_RANK[b.card.status] - STATUS_RANK[a.card.status] ||
    moodRank(b.card) - moodRank(a.card);
  scored.sort((a, b) => rank(a, b) || a.card.id.localeCompare(b.card.id));
  // Only ranked (worded) searches spread; a filter-only listing keeps its id order.
  const ordered =
    words.length > 0
      ? spreadTies(
          scored,
          (a, b) => rank(a, b) === 0,
          ({ card }) => packOf(card.id) ?? card.id,
        )
      : scored;
  const hits = ordered.map(({ card }) => card);
  return q.limit === undefined ? hits : hits.slice(0, q.limit);
}

export function info(index: CardIndex, ids: string[]): (ResolvedCard | { id: string; missing: true })[] {
  const byId = new Map(index.cards.map((card) => [card.id, card]));
  return ids.map((id) => byId.get(id) ?? { id, missing: true });
}

function safeRowText(value: string): string {
  return [...value]
    .map((character) => {
      const code = character.codePointAt(0)!;
      return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || BIDI_CONTROLS.has(code) ? '?' : character;
    })
    .join('');
}

function formatPreview(preview?: string): string {
  return preview ? `  preview=${safeRowText(preview)}` : '';
}

/** One search row: `id  kind/subkind  status  family  title`. */
export function formatRow(card: ResolvedCard): string {
  const kind =
    card.card_type === 'asset'
      ? `${card.kind ?? '-'}/${searchSubkind(card) ?? '-'}`
      : `collection/${kindsOf(card).join('+') || '-'}`;
  const generation = card.generation?.method === 'ai' ? `  [AI-generated: ${safeRowText(card.generation.tool)}]` : '';
  const madeBy = card.generated ? '  [Made by Game Maker]' : '';
  const status =
    card.status === 'measured' && kindsOf(card).includes('audio') ? 'measured [low-confidence]' : card.status;
  const tool = card.tool ? `  ${safeRowText(card.tool.url)}` : '';
  const preview =
    card.card_type === 'asset' && card.kind === 'tool' ? (card.previews?.sheet ?? card.previews?.thumb) : undefined;
  return `${[card.id, kind, status, cardStyleFamily(card) ?? '-', card.title].map(safeRowText).join('  ')}${tool}${formatPreview(preview)}${generation}${madeBy}`;
}

/** A recovered catalogue asset has no fully validated card, but it can still have a tool preview. */
export function formatCatalogRow({ asset, card, recoveredToolPreview }: CatalogHit): string {
  if (card) return formatRow(card);
  const preview = asset.kind === 'tool' && asset.rights.uses.length ? recoveredToolPreview : undefined;
  const label = [asset.id, String(asset.kind), asset.title].map(safeRowText).join('  ');
  return `${label}${formatPreview(preview)}${asset.aiGenerated ? '  [AI-generated]' : ''}`;
}
