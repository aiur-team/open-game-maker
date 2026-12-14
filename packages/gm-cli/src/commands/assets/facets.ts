import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { CATALOG_KINDS, facets, loadCatalog, loadIndex, searchCatalogPage, type CatalogKind } from '@ogm/asset-cards';

import { CARD_KIND_ALIASES, CATALOG_FILTER_FLAGS, FILTER_FLAGS, catalogTag, toQuery } from '../../assets-query.js';
import { EXIT, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';

export const command: GmCommand = {
  name: 'assets facets',
  summary: 'count catalogue facets and card tags over searchable assets',
  usage: '[words...] [filters]',
  example: 'assets facets --kind model',
  flags: {
    ...FILTER_FLAGS,
    ...CATALOG_FILTER_FLAGS,
    use: { ...FILTER_FLAGS.use!, help: 'allowed use, or all for ordinary catalogue searches' },
    proposed: { type: 'boolean', default: false, help: 'count proposed_tags instead' },
  },
  async run(ctx, args, flags) {
    const root = requireAssetsRoot(ctx);
    const index = await loadIndex(root);
    const legacyFilters = [
      'family',
      'mood',
      'genre',
      'set',
      'pov',
      'rig-id',
      'same-rig-as',
      'include-draft',
      'generated',
      'tier',
      'directions',
      'collection',
    ];
    const catalogKind = typeof flags.kind === 'string' && CATALOG_KINDS.includes(flags.kind as CatalogKind);
    const catalogFilter =
      catalogKind ||
      flags.pack ||
      flags.style ||
      flags.license ||
      flags.tag ||
      flags['ai-generated'] ||
      flags['exclude-ai-generated'] ||
      flags.use === 'all';
    const catalogOnly =
      !flags.proposed &&
      !legacyFilters.some((flag) => flags[flag]) &&
      catalogFilter &&
      existsSync(join(root, 'catalog.json'));
    const facetQuery = toQuery('assets facets', args, flags.use === 'all' ? { ...flags, use: 'in-game' } : flags);
    const alias = typeof flags.kind === 'string' ? CARD_KIND_ALIASES[flags.kind] : undefined;
    if (alias) {
      facetQuery.kind = alias.kind;
      facetQuery.subkind = [alias.subkind, facetQuery.subkind].filter(Boolean).join('/') || undefined;
    }
    let counts = facets(index, facetQuery, { proposed: flags.proposed === true });
    if (catalogOnly) {
      const catalogue = await loadCatalog(root, index);
      const page = searchCatalogPage(
        catalogue,
        {
          words: args.join(' '),
          ...(catalogKind ? { kind: flags.kind as CatalogKind } : {}),
          ...(typeof flags.pack === 'string' ? { pack: flags.pack } : {}),
          ...(typeof flags.style === 'string' ? { style: flags.style } : {}),
          ...(typeof flags.license === 'string' ? { license: flags.license } : {}),
          ...catalogTag(flags, 'assets facets'),
          ...(flags.use !== 'all' ? { use: String(flags.use ?? 'in-game') } : {}),
          ...(flags['ai-generated'] === true
            ? { aiGenerated: true }
            : flags['exclude-ai-generated']
              ? { aiGenerated: false }
              : {}),
        },
        1,
      );
      counts = { ...counts, ...page.facets };
    }
    for (const [facet, values] of Object.entries(counts)) {
      const sorted = Object.entries(values).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      if (ctx.json) {
        printJson(ctx, { facet, values: sorted.length, counts: Object.fromEntries(sorted) });
        continue;
      }
      for (const [value, count] of sorted.slice(0, ctx.limit)) ctx.out(`${facet}  ${value}  ${count}`);
      if (sorted.length > ctx.limit)
        ctx.out(`${facet}  +${sorted.length - ctx.limit} more values  (--limit ${sorted.length})`);
    }
    ctx.emit('assets.facets', { args, facets: Object.keys(counts).length });
    return EXIT.ok;
  },
};
