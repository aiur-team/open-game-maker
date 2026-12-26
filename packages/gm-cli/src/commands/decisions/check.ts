import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CommandError, EXIT, type GmCommand } from '../../command.js';
import {
  inventoryFile,
  inventoryPath,
  namedGameIsRoot,
  readInventory,
  renderInventory,
} from '../../decision-inventory.js';
import { reviewScreens } from '../../look/screens.js';
import { gameMetadataDir, workspaceRoot } from '../../outbox.js';

export const command: GmCommand = {
  name: 'decisions check',
  summary: 'validate the creator decision inventory and its rendered markdown',
  usage: '[--game <slug>]',
  flags: { game: { type: 'string', help: 'game slug (defaults to the current game)' } },
  async run(ctx, _args, flags) {
    const current = inventoryPath(ctx.cwd);
    const selected = typeof flags.game === 'string' && flags.game.trim() ? flags.game.trim() : undefined;
    const slug = selected ?? current.slug;
    const root = workspaceRoot(ctx.cwd);
    const rootGame = selected === undefined ? current.rootGame : namedGameIsRoot(root, slug);
    const game = rootGame ? root : join(root, 'games', slug);
    /* Throws on a host-owned screen listed as the game's look target. */
    try {
      /* A root game's review files are where its metadata is: `ogm/` on an overlay fork. */
      reviewScreens(rootGame || !existsSync(game) ? gameMetadataDir(rootGame ? root : ctx.cwd, root) : game);
    } catch (error) {
      throw new CommandError(error instanceof Error ? error.message : String(error));
    }
    const target = inventoryFile(root, slug, rootGame);
    const inventory = readInventory(target);
    const mdFile = target.replace(/decisions\.json$/, 'decisions.md');
    let markdown = '';
    try {
      markdown = readFileSync(mdFile, 'utf8');
    } catch {
      /* stale/missing is reported below */
    }
    const stale = markdown !== renderInventory(inventory);
    if (ctx.json)
      ctx.out(JSON.stringify({ game: slug, ok: !stale, decisions: inventory.length, markdown: mdFile, stale }));
    else if (stale) ctx.err(`decisions.md is stale; run gm decisions render for ${slug}`);
    else ctx.out(`decisions ok: ${inventory.length} entries for ${slug}`);
    return stale ? EXIT.failed : EXIT.ok;
  },
};
