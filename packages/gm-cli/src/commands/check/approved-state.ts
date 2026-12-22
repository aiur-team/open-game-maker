import { join, resolve } from 'node:path';
import { checkApprovedState } from '../../approved-state-check.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { saveApprovedReference } from '../../look/approved-reference.js';
import { gameMetadataDir, workspaceRoot } from '../../outbox.js';

export const command: GmCommand = {
  name: 'check approved-state',
  summary: 'check locked game media and compare approved screen elements against the built game',
  usage: '[--game <slug>] [--dist <path>] [--out <path>] [--base <ref>] [--screen <id>] | --capture-reference <json>',
  flags: {
    game: { type: 'string', help: 'select a game under games/ from a multi-game repository' },
    base: { type: 'string', help: 'trusted decision inventory base (defaults to origin/main)' },
    dist: { type: 'string', help: 'build to check, relative to the game (defaults to dist)' },
    out: { type: 'string', help: 'comparison output, relative to the game (defaults to look/approved-state)' },
    screen: { type: 'string', help: 'check the named screen even if its watched files have no changes' },
    'ci-built': { type: 'boolean', help: 'game CI already built the merge tree; omit a passing creator-card receipt' },
    'capture-reference': { type: 'string', help: 'save a reference still with the capture settings in a JSON file' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('unexpected argument', 'gm help check approved-state');
    const root = workspaceRoot(ctx.cwd, {});
    const slug = flags.game;
    if (slug !== undefined && (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]*$/u.test(slug)))
      throw new UsageError('invalid game slug', 'gm help check approved-state');
    const game = typeof slug === 'string' ? join(root, 'games', slug) : gameMetadataDir(ctx.cwd, root);
    if (typeof flags['capture-reference'] === 'string') {
      if (flags.base || flags.screen)
        throw new UsageError('a reference capture cannot run a comparison', 'gm help check approved-state');
      ctx.out(
        JSON.stringify(
          await saveApprovedReference(ctx, {
            root,
            game,
            dist: resolve(game, (flags.dist as string | undefined) ?? 'dist'),
            out: resolve(game, (flags.out as string | undefined) ?? 'look/approved-state'),
            config: resolve(ctx.cwd, flags['capture-reference']),
          }),
        ),
      );
      return EXIT.ok;
    }
    if (flags['ci-built'] && !flags.base)
      throw new UsageError('--ci-built requires --base', 'gm help check approved-state');
    const result = await checkApprovedState(ctx, game, { ...flags, ciBuilt: flags['ci-built'] === true });
    if (ctx.json) ctx.out(JSON.stringify({ ok: !result.problems.length, ...result }));
    else {
      result.problems.forEach(ctx.err);
      result.sheets.forEach((sheet) => ctx.out(`approved-state comparison ${sheet}`));
    }
    return result.problems.length ? EXIT.failed : EXIT.ok;
  },
};
