import { resolve } from 'node:path';

import {
  COLLECTION_MAX,
  SHEET_MAX,
  cardById,
  isAtlasSpriteId,
  loadIndex,
  materializeAtlasSprite,
  writeCollectionSheets,
  writeSheet,
  type ResolvedCard,
} from '@ogm/asset-cards';

import { EXIT, UsageError, type GmCommand } from '../../command.js';

/** The cards of some ids, with the previews and the sprites that the library itself holds. */
async function libraryCards(root: string, ids: string[]): Promise<{ root: string; cards: ResolvedCard[] }> {
  const index = await loadIndex(root);
  const found = ids.map((id) => cardById(root, index, id) ?? { id, missing: true as const });
  const missing = found.filter((card) => 'missing' in card).map((card) => card.id);
  if (missing.length > 0)
    throw new UsageError(`unknown card id ${missing.join(', ')}`, 'gm assets search <words> to find ids');
  const cards = await Promise.all(
    (found as ResolvedCard[]).map(async (card) => {
      if (!isAtlasSpriteId(card.id)) return card;
      return (await materializeAtlasSprite(root, card))?.card ?? card;
    }),
  );
  return { root, cards };
}

export const command: GmCommand = {
  name: 'assets sheet',
  summary: `labelled PNG grid of the cards' existing previews (up to ${SHEET_MAX})`,
  usage: '<id...> [--out sheet.png] [--collections [--type <word>]]',
  example: 'assets sheet <sword ids...> --collections --type swords --out swords.png',
  flags: {
    out: { type: 'string', default: 'sheet.png', help: 'PNG to write' },
    collections: {
      type: 'boolean',
      default: false,
      help: 'one numbered image per pack and type (<out>-<pack>-<type>.png) plus <out>.json mapping numbers to ids',
    },
    type: { type: 'string', help: 'with --collections: the type word for every id (default: card subkind or kind)' },
  },
  async run(ctx, args, flags) {
    const collections = flags.collections === true;
    const max = collections ? COLLECTION_MAX : SHEET_MAX;
    if (args.length === 0) throw new UsageError('no card id given', 'gm assets sheet <id...>');
    if (args.length > max) throw new UsageError(`at most ${max} ids per sheet`, `gm assets sheet <up to ${max} ids>`);
    if (flags.type !== undefined && !collections)
      throw new UsageError('--type needs --collections', 'gm assets sheet <id...> --collections --type <word>');
    const { root, cards } = ctx.assetsRoot
      ? await libraryCards(ctx.assetsRoot, args)
      : await (await import('../../library-app/catalogue.js')).previewCards(ctx, args);
    const out = resolve(ctx.cwd, flags.out as string);
    if (collections) {
      const type = flags.type as string | undefined;
      const { legend, groups } = await writeCollectionSheets(root, cards, out, type === undefined ? {} : { type });
      if (ctx.json) ctx.out(JSON.stringify({ legend, groups }));
      else {
        for (const group of groups)
          ctx.out(`wrote ${group.file} (${group.pack} · ${group.type}: ${group.items.length} numbered)`);
        ctx.out(`wrote ${legend} (number → id)`);
      }
      ctx.emit('assets.sheet', { args, out: legend, cells: cards.length });
      return EXIT.ok;
    }
    const { cells } = await writeSheet(root, cards, out);
    if (ctx.json) ctx.out(JSON.stringify({ out, cells }));
    else ctx.out(`wrote ${out} (${cells} cells)`);
    ctx.emit('assets.sheet', { args, out, cells });
    return EXIT.ok;
  },
};
