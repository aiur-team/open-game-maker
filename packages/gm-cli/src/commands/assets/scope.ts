import { EMPTY_ASSET_SCOPE, AssetScope, normalizeAssetScope, resolveAssetScope } from '@ogm/contracts';

import { assetScopeLocation, catalogScopePacks, readAssetScope, writeAssetScope } from '../../asset-scope.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';

const DIMENSIONS = { artist: 'artists', style: 'styles', pack: 'packs', subpack: 'subpacks' } as const;
type Dimension = keyof typeof DIMENSIONS;
const ACTIONS = ['include', 'exclude', 'drop'] as const;

export const command: GmCommand = {
  name: 'assets scope',
  summary: "show or edit which artists, styles, packs and sub-packs a game's assets come from",
  usage: '[include|exclude|drop <artist|style|pack|subpack> <id...>] [--game <slug>]',
  example: 'assets scope include artist kenney --game goblin-cellar',
  flags: {
    game: { type: 'string', help: 'the game, from anywhere in the workspace (default: the current game folder)' },
  },
  async run(ctx, args, flags) {
    const place = assetScopeLocation(ctx.cwd, typeof flags.game === 'string' ? flags.game : undefined);
    let scope = readAssetScope(place.file) ?? EMPTY_ASSET_SCOPE;
    if (args.length) {
      const [action, dimension, ...ids] = args;
      if (!ACTIONS.includes(action as (typeof ACTIONS)[number]) || !(dimension! in DIMENSIONS) || !ids.length)
        throw new UsageError('expected include|exclude|drop, a kind and ids', 'gm assets scope include artist kenney');
      const key = DIMENSIONS[dimension as Dimension];
      const without = (list: string[]) => list.filter((id) => !ids.includes(id));
      const next = {
        version: 1 as const,
        include: { ...scope.include, [key]: without(scope.include[key]) },
        exclude: { ...scope.exclude, [key]: without(scope.exclude[key]) },
      };
      if (action !== 'drop') next[action as 'include' | 'exclude'][key].push(...ids);
      const parsed = AssetScope.safeParse(next);
      if (!parsed.success)
        throw new UsageError(
          `invalid ${dimension} id`,
          'ids are lowercase-hyphenated; a sub-pack is <pack>/<folder>, e.g. kenney-castle-kit/walls',
        );
      scope = normalizeAssetScope(parsed.data);
      writeAssetScope(place.file, scope);
      ctx.emit('assets.scope', { game: place.slug, action, dimension, ids });
    }
    const root = ctx.assetsRoot;
    const packs = root ? resolveAssetScope(scope, await catalogScopePacks(root)) : undefined;
    if (ctx.json) {
      printJson(ctx, { game: place.slug, scope, ...(packs ? { resolved: packs } : {}) });
      return EXIT.ok;
    }
    for (const side of ['include', 'exclude'] as const)
      for (const [name, key] of Object.entries(DIMENSIONS))
        for (const id of scope[side][key]) ctx.out(`${side} ${name} ${id}`);
    if (packs) {
      ctx.err(`${packs.packs.length} pack${packs.packs.length === 1 ? '' : 's'} in scope`);
      for (const id of packs.packs) ctx.out(`pack ${id}`);
    }
    return EXIT.ok;
  },
};
