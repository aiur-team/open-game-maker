import type { CatalogAsset, CatalogPack, SearchQuery } from '@ogm/asset-cards';
import { CATALOG_KINDS, formatCatalogRow, packOf, type CatalogKind } from '@ogm/asset-cards/catalogue-search';
import { assetScopeMatcher, type AssetScopePack, type ResolvedAssetScope } from '@ogm/contracts';

import { EXIT, UsageError, type GmContext } from '../command.js';
import { printJson } from '../context.js';
import { matchSummary } from '../match-summary.js';
import { catalogue } from './catalogue.js';

export { requireApp } from './catalogue.js';

const PAGE = 100;
/** A filter of the game's own is applied here, so a rare match may be far down; after this many pages it stops. */
const MAX_PAGES = 20;
/** These need the whole card, which only the library itself has. */
const LIBRARY_ONLY = ['mood', 'set', 'pov', 'rig-id', 'same-rig-as', 'include-draft', 'generated', 'tier'];
const NEEDS_LIBRARY = [...LIBRARY_ONLY, 'directions', 'collection'];
/** The kinds of cards that the catalogue calls something else. */
const KINDS: Record<string, CatalogKind[]> = {
  anim: ['animation'],
  vfx: ['effect'],
  ui: ['ui-kit'],
  inspiration: ['map'],
  audio: ['music', 'sfx', 'voice'],
};

type Page = { assets: CatalogAsset[]; nextCursor: string | null; matches?: Record<string, number> };
type Filter = {
  offset: number;
  /** The game's allowlist, for `--allowed`. */
  only?: { ids: ReadonlySet<string>; packs: ReadonlySet<string>; excluded: ReadonlySet<string> };
  scope?: ResolvedAssetScope;
  toolScope?: ResolvedAssetScope;
};

export async function appScopePacks(ctx: GmContext): Promise<AssetScopePack[]> {
  const { packs } = await catalogue<{ packs: CatalogPack[] }>(ctx, '/packs');
  return packs.map(({ id, artist, styles, subpacks }) => ({ id, artist, styles, subpacks }));
}

/** `kind/subkind` of a card as the kinds and the type of the catalogue. */
function kindsOf({ kind, subkind }: SearchQuery): { kinds: string[]; type?: string } {
  if (!kind) return { kinds: [] };
  const [top, rest] = subkind?.split('/') ?? [];
  if (kind === 'audio' && KINDS.audio!.includes(top as CatalogKind)) return { kinds: [top!], type: rest };
  const kinds = KINDS[kind] ?? [kind];
  if (!kinds.every((name) => CATALOG_KINDS.includes(name as CatalogKind)))
    throw new UsageError(`unknown kind "${kind}"`, `--kind ${CATALOG_KINDS.join('|')}`);
  return { kinds, type: top };
}

function parameters(words: string[], flags: Record<string, unknown>, q: SearchQuery): URLSearchParams {
  const needs = NEEDS_LIBRARY.find((name) => flags[name] !== undefined && flags[name] !== false);
  if (needs)
    throw new UsageError(
      `--${needs} needs the asset library itself, which this machine does not have`,
      'gm assets search <words> --kind, --pack, --style, --genre, --license, --rights or --tag',
    );
  const { kinds, type } = kindsOf(q);
  const query = new URLSearchParams();
  const add = (name: string, values: readonly unknown[] | undefined) => {
    for (const value of values ?? []) if (typeof value === 'string' && value) query.append(name, value);
  };
  add('q', [words.join(' ')]);
  add('kind', kinds);
  add('type', [type]);
  add('pack', [flags.pack]);
  add('style', [flags.style ?? q.family]);
  add('genre', q.genres);
  add('license', [flags.license]);
  add('rights', [flags.rights]);
  add('tag', [flags.tag]);
  add('use', [flags.use]);
  add('gameFamily', [q.gameFamily]);
  add('gameSet', q.gameSets);
  add('gamePack', q.gamePacks);
  if (flags['ai-generated'] === true) query.set('aiGenerated', 'true');
  else if (q.excludeAiGenerated) query.set('aiGenerated', 'false');
  return query;
}

/** What the catalogue of the app finds, in its order, within this game's own scope and allowlist. */
async function searchApp(
  ctx: GmContext,
  words: string[],
  flags: Record<string, unknown>,
  q: SearchQuery,
  { offset, only, scope, toolScope }: Filter,
): Promise<{ hits: CatalogAsset[]; matches?: Record<string, number>; more?: string }> {
  const query = parameters(words, flags, q);
  const inScope = scope ? assetScopeMatcher(scope) : () => true;
  const inToolScope = toolScope ? assetScopeMatcher(toolScope) : inScope;
  const fits = (asset: CatalogAsset) =>
    (asset.kind === 'tool' && asset.cardType !== 'collection' ? inToolScope : inScope)(asset.id) &&
    (!only || (!only.excluded.has(asset.id) && (only.ids.has(asset.id) || only.packs.has(packOf(asset.id) ?? ''))));
  const filtered = Boolean(only || scope);
  const want = offset + ctx.limit;
  query.set('limit', String(filtered ? PAGE : Math.min(PAGE, Math.max(1, want))));
  const found: CatalogAsset[] = [];
  let matches: Record<string, number> = {};
  for (let page = 1; ; page += 1) {
    const answer = await catalogue<Page>(ctx, `/assets?${query}`);
    found.push(...answer.assets.filter(fits));
    if (page === 1) matches = answer.matches ?? {};
    if (!answer.nextCursor || found.length >= want) break;
    if (filtered && page === MAX_PAGES) {
      ctx.err(`only the first ${MAX_PAGES * PAGE} results were compared with this game's scope; use more words`);
      break;
    }
    query.set('cursor', answer.nextCursor);
  }
  const hits = found.slice(offset, want);
  /* The app counts all its matches, so with a filter of the game its number would be too high. */
  if (!filtered) return { hits, matches };
  return { hits, ...(found.length > want ? { more: `more results: --offset ${want}` } : {}) };
}

/** Without a library on this machine, the app that it is signed in at searches its own (#4694). */
export async function searchInApp(...search: Parameters<typeof searchApp>): Promise<number> {
  const [ctx, args, flags, , { offset }] = search;
  const { hits, matches, more } = await searchApp(...search);
  for (const asset of hits) {
    if (ctx.json) printJson(ctx, asset);
    else ctx.out(formatCatalogRow({ asset }));
  }
  if (!hits.length && !ctx.json && offset === 0) ctx.err('no hits. Try: fewer words');
  const line = matches ? matchSummary(matches, offset, hits.length) : more;
  if (args.length > 0 && !ctx.json && line) ctx.err(line);
  ctx.emit('assets.search', { args, flags: { ...flags, help: undefined }, hits: hits.length });
  return EXIT.ok;
}
