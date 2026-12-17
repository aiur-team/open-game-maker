import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ResolvedCard } from '@ogm/asset-cards';
import {
  CATALOG_KINDS,
  CATALOG_RIGHTS,
  CatalogSearchBusyError,
  familyFor,
  formatCatalogRow,
  formatRow,
  packOf,
  readToolsPack,
  searchCatalogue,
  setFor,
  TOOLS_PACK,
  withFullCatalogSearchLock,
  type CatalogKind,
  type CatalogRightsFilter,
} from '@ogm/asset-cards/catalogue-search';

import { assetScopeMatcher, resolveAssetScope, type ResolvedAssetScope } from '@ogm/contracts';

import { assetScopeLocation, catalogScopePacks, currentAssetScopeLocation, readAssetScope } from '../../asset-scope.js';
import { CARD_KIND_ALIASES, CATALOG_FILTER_FLAGS, FILTER_FLAGS, catalogTag, toQuery } from '../../assets-query.js';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';

function reportBusySearch(error: unknown): never {
  if (error instanceof CatalogSearchBusyError) throw new CommandError(error.message);
  throw error;
}

/** An installed tools pack can supply the first pack in an otherwise empty catalogue. */
async function hasSearchCatalogue(root: string): Promise<boolean> {
  const file = join(root, 'catalog.json');
  if (!existsSync(file)) return false;
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { packs?: unknown } | null;
  return Array.isArray(parsed?.packs) && (parsed.packs.length > 0 || (await readToolsPack(root)) !== undefined);
}

/** The game's style family and compatibility sets inferred from `./assets.lock.json`. */
function lockContext(cwd: string): { family: string; sets: string[]; packs: string[] } | undefined {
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
      const set = pack && familyFor(pack) === lock.family ? setFor(pack) : undefined;
      if (set) sets.add(set.id);
    }
  }
  return { family: lock.family, sets: [...sets], packs: [...packs] };
}

/**
 * One stderr line after a worded search: how many matched, from which packs, and how to page (#1665). Agents read
 * only the first page; without this they never learned that a second pack had the same thing.
 */
export function matchSummary(packs: Record<string, number>, offset: number, shown: number): string | undefined {
  const total = Object.values(packs).reduce((sum, n) => sum + n, 0);
  if (total === 0 || (offset === 0 && shown >= total)) return undefined;
  const ranked = Object.entries(packs).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const listed = ranked.slice(0, 8).map(([pack, n]) => `${pack} ${n}`);
  if (ranked.length > 8) listed.push(`${ranked.length - 8} more packs`);
  const range = shown > 0 ? `showing ${offset + 1}-${offset + shown}` : `none at --offset ${offset}`;
  const next = offset + shown < total ? `; next page: --offset ${offset + shown}` : '';
  return `${total} matches in ${ranked.length} pack${ranked.length === 1 ? '' : 's'} (${range}): ${listed.join(', ')}${next}`;
}

export const command: GmCommand = {
  name: 'assets search',
  summary: 'find assets and collections by words and filters (in-game rights by default)',
  usage: '[<words...>] [filters]',
  example: 'assets search dungeon wall --kind model/kit',
  flags: {
    ...FILTER_FLAGS,
    ...CATALOG_FILTER_FLAGS,
    rights: { type: 'string', help: 'catalogue rights category (cc0, credit, in-game, no-ai)' },
    use: { ...FILTER_FLAGS.use!, help: 'allowed use, or all for ordinary catalogue searches' },
    'any-family': { type: 'boolean', default: false, help: "search outside this game's style family (needs --reason)" },
    reason: { type: 'string', help: "why the search leaves this game's family (logged)" },
    allowed: { type: 'boolean', default: false, help: "only assets on this game's allowlist" },
    game: { type: 'string', help: 'search as this game (its asset scope), from anywhere in the workspace' },
    'any-scope': { type: 'boolean', default: false, help: "search outside this game's asset scope (needs --reason)" },
    offset: { type: 'number', default: 0, help: 'skip the first N results (the next page starts at --offset <limit>)' },
  },
  async run(ctx, args, flags) {
    const assetsRoot = requireAssetsRoot(ctx);
    // Imported only for --allowed: the allowlist helpers load the contracts' schemas (#1896).
    const selection = flags.allowed === true ? await import('../../assets-allowlist.js') : undefined;
    const file = selection?.allowlistPath(ctx.cwd);
    const snapshot = file ? selection?.readSelection(file) : undefined;
    const list = snapshot?.list;
    const rules = snapshot?.rules;
    const allowed = list ? new Set(list.assets.map((entry) => entry.id)) : undefined;
    const allowedPacks = new Set(rules?.packs.map((entry) => entry.id) ?? []);
    const excluded = new Set(rules?.excluded ?? []);
    const allUses = flags.use === 'all';
    const offset = Number(flags.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0)
      throw new UsageError('--offset must be a whole number, 0 or more', 'gm assets search <words> --offset 10');
    const worded = args.length > 0;
    const q = toQuery('assets search', args, allUses ? { ...flags, use: 'in-game' } : flags);
    // R55: inside a game repo, search stays in the lockfile's family (plus `any`) unless an exception is logged.
    const anyFamily = flags['any-family'] === true;
    const reason = typeof flags.reason === 'string' ? flags.reason.trim() : '';
    if (anyFamily && !reason) {
      throw new UsageError('--any-family needs --reason', 'gm assets search <words> --any-family --reason "<why>"');
    }
    // #2382: a game's asset scope (docs/<slug>/assets.scope.json) bounds the search unless an exception is logged.
    const anyScope = flags['any-scope'] === true;
    if (anyScope && !reason) {
      throw new UsageError('--any-scope needs --reason', 'gm assets search <words> --any-scope --reason "<why>"');
    }
    const place =
      typeof flags.game === 'string' ? assetScopeLocation(ctx.cwd, flags.game) : currentAssetScopeLocation(ctx.cwd);
    const savedScope = place ? readAssetScope(place.file) : undefined;
    if (typeof flags.game === 'string' && !savedScope && !anyScope) {
      throw new UsageError(
        `${flags.game} has no asset scope`,
        `gm assets scope include artist <id> --game ${flags.game}`,
      );
    }
    let scope: ResolvedAssetScope | undefined;
    let toolScope: ResolvedAssetScope | undefined;
    if (savedScope && !anyScope && !allowed) {
      const packs = await catalogScopePacks(assetsRoot);
      scope = resolveAssetScope(savedScope, packs);
      // Art-pack inclusions do not prevent discovering tools. Explicit tool selections and exclusions still win.
      const included = savedScope.include;
      const hasInclusions = Object.values(included).some((ids) => ids.length > 0);
      const selectedTools =
        included.packs.includes(TOOLS_PACK) || included.subpacks.some((id) => id.startsWith(`${TOOLS_PACK}/`));
      const discoveryScope =
        hasInclusions && !selectedTools
          ? { ...savedScope, include: { ...included, packs: [...included.packs, TOOLS_PACK] } }
          : savedScope;
      toolScope = resolveAssetScope(discoveryScope, packs);
    }
    if (savedScope && anyScope)
      ctx.emit('assets.scope_exception', { game: place?.slug, reason, query: args.join(' ') });
    const lock = lockContext(place?.folder ?? ctx.cwd);
    const gameFamily = lock?.family;
    // `--family` picks another family for a lineup; leaving the game's family still needs a logged reason.
    const leaves = gameFamily !== undefined && (anyFamily || (q.family !== undefined && q.family !== gameFamily));
    if (leaves && !reason) {
      throw new UsageError(
        `--family ${q.family} is outside this game's family (${gameFamily})`,
        `gm assets search <words> --family ${q.family} --reason "<why>"`,
      );
    }
    if (lock && gameFamily && !leaves) {
      q.gameFamily = gameFamily;
      if (!q.family && lock.sets.length > 0) {
        q.gameSets = lock.sets;
        q.gamePacks = lock.packs;
      }
    }
    // Explicit allowlist selections are creator-authorized, including choices outside the initial lock.
    // The allowlist filter still restricts every returned asset to an admitted id or pack.
    if (allowed) {
      q.gameFamily = undefined;
      q.gameSets = undefined;
      q.gamePacks = undefined;
    }
    if (leaves) ctx.emit('assets.family_exception', { family: gameFamily, reason, query: args.join(' ') });
    // Ordinary searches share the catalogue index and ordering. Specialist filters search cards directly.
    const catalogQuery =
      !q.family &&
      !q.set &&
      !q.pov &&
      !q.rigId &&
      !q.sameRigAs &&
      !q.includeDraft &&
      !q.generated &&
      !q.tier &&
      !q.directions &&
      !q.collection &&
      !q.subkind &&
      !q.moods?.length &&
      !q.genres?.length &&
      (!q.kind || CATALOG_KINDS.includes(q.kind as CatalogKind));
    if (flags.rights !== undefined && !CATALOG_RIGHTS.includes(flags.rights as CatalogRightsFilter))
      throw new UsageError('unknown rights category', 'gm assets search --rights cc0');
    const catalogueFilters = {
      ...(typeof flags.pack === 'string' ? { pack: flags.pack } : {}),
      ...(typeof flags.style === 'string' ? { style: flags.style } : {}),
      ...(typeof flags.license === 'string' ? { license: flags.license } : {}),
      ...catalogTag(flags, 'assets search'),
      ...(typeof flags.rights === 'string' ? { rightsFilter: flags.rights as CatalogRightsFilter } : {}),
      ...(flags['ai-generated'] === true ? { aiGenerated: true } : q.excludeAiGenerated ? { aiGenerated: false } : {}),
    };
    if (catalogQuery && (await hasSearchCatalogue(assetsRoot))) {
      const query = {
        words: args.join(' '),
        kind: q.kind as CatalogKind | undefined,
        use: allUses ? undefined : q.use,
        ...catalogueFilters,
        gameFamily: q.gameFamily,
        gameSets: q.gameSets,
        gamePacks: q.gamePacks,
        allowedIds: allowed ? [...allowed].sort() : undefined,
        allowedPacks: allowed ? [...allowedPacks].sort() : undefined,
        excludedIds: allowed ? [...excluded].sort() : undefined,
        scope,
        toolScope,
      };
      const matches: Record<string, number> = {};
      const pageEnd = offset + ctx.limit;
      const lookahead = query.pack !== undefined && ctx.limit > 0 && !worded && !ctx.json ? 1 : 0;
      const page = await searchCatalogue(assetsRoot, query, pageEnd + lookahead, matches).catch(reportBusySearch);
      const hits = page.slice(offset, pageEnd);
      for (const hit of hits) {
        if (ctx.json) printJson(ctx, hit.card ?? hit.asset);
        else ctx.out(formatCatalogRow(hit));
      }
      if (!hits.length && !ctx.json && offset === 0)
        ctx.err('no hits. Try: fewer words, --include-draft, or gm assets facets');
      const line = worded && !ctx.json ? matchSummary(matches, offset, hits.length) : undefined;
      if (line) ctx.err(line);
      if (lookahead && page.length > pageEnd) ctx.err(`More results in this pack. Next page: --offset ${pageEnd}`);
      // A crowded first page can hide matching tools below same-named pack assets (#1617).
      if (
        worded &&
        !ctx.json &&
        offset === 0 &&
        hits.length === ctx.limit &&
        !query.kind &&
        !hits.some(({ asset }) => asset.kind === 'tool')
      ) {
        const tools = await searchCatalogue(assetsRoot, { ...query, kind: 'tool' }, 3).catch(reportBusySearch);
        for (const hit of tools) if (hit.asset.cardType !== 'collection') ctx.err(`tool: ${formatCatalogRow(hit)}`);
      }
      ctx.emit('assets.search', { args, flags: { ...flags, help: undefined }, hits: hits.length });
      return EXIT.ok;
    }
    return withFullCatalogSearchLock(assetsRoot, async () => {
      // The card loaders are imported only here, so a catalogue search skips their start-up cost (#1896).
      const { ATLAS_PACK, cardById, isAtlasSpriteId, loadIndex, search, searchAtlas } =
        await import('@ogm/asset-cards');
      const index = await loadIndex(assetsRoot);
      if (q.sameRigAs && !index.cards.some((card) => card.id === q.sameRigAs)) {
        throw new UsageError(`unknown card id "${q.sameRigAs}"`, 'gm assets search <words> to find an id');
      }
      if (flags.rights)
        throw new UsageError('--rights requires an ordinary catalogue search', 'gm assets search --rights cc0');
      const catalogueOnly = ['pack', 'style', 'license', 'tag'].find((name) => flags[name] !== undefined);
      const unsupported = catalogueOnly ?? (flags['ai-generated'] === true ? 'ai-generated' : undefined);
      if (unsupported)
        throw new UsageError(
          `--${unsupported} requires an ordinary catalogue search`,
          `gm assets search <words> --${unsupported}${unsupported === 'ai-generated' ? '' : ' <value>'}`,
        );
      if (allUses)
        throw new UsageError(
          '--use all requires an ordinary catalogue search (no specialist card filters)',
          'gm assets search <words> --use all',
        );
      // Specialist card filters use the card vocabulary; translate catalogue aliases for those searches.
      const alias = q.kind && CARD_KIND_ALIASES[q.kind];
      if (alias) {
        q.kind = alias.kind;
        q.subkind = [alias.subkind, q.subkind].filter(Boolean).join('/') || undefined;
      }
      const allowedAtlas =
        allowed && !allowedPacks.has(ATLAS_PACK)
          ? [...allowed]
              .filter(isAtlasSpriteId)
              .map((id) => cardById(assetsRoot, index, id))
              .filter((card): card is ResolvedCard => card !== undefined && packOf(card.id) === ATLAS_PACK)
          : undefined;
      const inScope = scope ? assetScopeMatcher(scope) : () => true;
      const inToolScope = toolScope ? assetScopeMatcher(toolScope) : inScope;
      const want = offset + ctx.limit;
      const atlasHits = allowedAtlas
        ? search({ ...index, cards: allowedAtlas.filter((card) => !excluded.has(card.id)) }, { ...q, limit: want })
        : searchAtlas(assetsRoot, index, { ...q, limit: want }, allowed ? [...excluded] : undefined);
      const atlas = atlasHits.filter((card) => inScope(card.id));
      const atlasSubjectPrefix = `t1:${ATLAS_PACK}/subjects/`;
      const indexed = search(
        {
          ...index,
          cards: index.cards.filter(
            (card) =>
              !card.id.startsWith(atlasSubjectPrefix) &&
              !excluded.has(card.id) &&
              (card.card_type === 'asset' && card.kind === 'tool' ? inToolScope(card.id) : inScope(card.id)) &&
              (!allowed || allowed.has(card.id) || allowedPacks.has(packOf(card.id) ?? '')),
          ),
        },
        { ...q, limit: undefined },
      );
      const merged: typeof indexed = [];
      const seen = new Set<string>();
      for (let at = 0; merged.length < want && (at < indexed.length || at < atlas.length); at += 1) {
        for (const card of [indexed[at], atlas[at]]) {
          if (card && !seen.has(card.id) && merged.length < want) {
            seen.add(card.id);
            merged.push(card);
          }
        }
      }
      const hits = merged.slice(offset);
      const matches: Record<string, number> = {};
      const indexedIds = new Set(indexed.map((card) => card.id));
      for (const card of [...indexed, ...atlas.filter((card) => !indexedIds.has(card.id))]) {
        const pack = packOf(card.id) ?? card.id;
        matches[pack] = (matches[pack] ?? 0) + 1;
      }
      for (const card of hits) {
        if (ctx.json) printJson(ctx, card);
        else {
          const subject =
            packOf(card.id) === ATLAS_PACK ? card.describe?.objects?.[0]?.replaceAll('-', ' ') : undefined;
          ctx.out(`${formatRow(card)}${subject ? `  [subject: ${subject}]` : ''}`);
        }
      }
      if (hits.length === 0 && !ctx.json && offset === 0)
        ctx.err('no hits. Try: fewer words, --include-draft, or gm assets facets');
      const line = worded && !ctx.json ? matchSummary(matches, offset, hits.length) : undefined;
      if (line) ctx.err(line);
      ctx.emit('assets.search', { args, flags: { ...flags, help: undefined }, hits: hits.length });
      return EXIT.ok;
    }).catch(reportBusySearch);
  },
};
