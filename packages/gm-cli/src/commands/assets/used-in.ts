import { resolve } from 'node:path';

import { usedInByAsset, writeUsedIn } from '@ogm/asset-cards';

import { scanGames } from '../../assets-export/plan.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';
import { scanUsedIn, usedInGames } from '../../used-in.js';
import { assetFolders } from '../../asset-game-paths.js';

const USAGE = 'gm assets used-in [<id>] [--games-dir <dir>] [--write]';

export const command: GmCommand = {
  name: 'assets used-in',
  summary: "where each listed asset is used: game, file and line, from the games' src/ and index.html",
  usage: '[<id>] [--games-dir <dir>] [--write]',
  example: 'assets used-in t1:kenney-mini-dungeon/character-orc@1.0',
  flags: {
    'games-dir': {
      type: 'string',
      help: 'directory whose child directories are game repos (default: this game, else ./games)',
    },
    write: {
      type: 'boolean',
      default: false,
      help: "save the scan as the library's used-in index the catalogue reads",
    },
  },
  async run(ctx, args, flags) {
    if (args.length > 1) throw new UsageError('assets used-in takes at most one asset id', USAGE);
    const games =
      typeof flags['games-dir'] === 'string'
        ? await scanGames(resolve(ctx.cwd, flags['games-dir']))
        : await usedInGames(assetFolders(ctx.cwd).files);
    if (games.length === 0) throw new UsageError('no assets.lock.json here and no games/ beside it', USAGE);
    const scanned = await scanUsedIn(games);
    if (flags.write === true) await writeUsedIn(requireAssetsRoot(ctx), scanned);
    const byAsset = usedInByAsset({ version: 1, games: scanned });
    const ids = args[0] !== undefined ? [args[0]] : [...byAsset.keys()].sort();
    let places = 0;
    for (const id of ids) {
      const usedIn = byAsset.get(id) ?? [];
      places += usedIn.length;
      if (ctx.json) printJson(ctx, { id, usedIn });
      else for (const site of usedIn) ctx.out(`${id}  ${site.game}  ${site.file}:${site.line}`);
    }
    ctx.emit('assets.used-in', { games: games.length, assets: ids.length, places, written: flags.write === true });
    return EXIT.ok;
  },
};
