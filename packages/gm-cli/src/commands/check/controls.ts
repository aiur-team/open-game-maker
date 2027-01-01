import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { planTable, reportControls } from '../../controls-layouts.js';
import { findControlsGame } from '../../controls-manifest.js';
import { checkGameLocation } from './index.js';

export const command: GmCommand = {
  name: 'check controls',
  summary: 'verify host control declarations, warn about drifting layouts and detect common game-drawn controls',
  usage: '[--explain] [--json]',
  example: 'check controls',
  flags: {
    explain: { type: 'boolean', default: false, help: 'print each control set and what differs from the home layout' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help check controls');
    const { game, standalone } = checkGameLocation(ctx.cwd);
    const controlsGame = standalone ? game : (findControlsGame(ctx.cwd) ?? game);
    const { errors, warnings, known, sets } = reportControls(ctx, controlsGame);
    if (ctx.json)
      ctx.out(JSON.stringify({ ok: errors.length === 0, errors, known, warnings, ...(flags.explain ? { sets } : {}) }));
    else if (flags.explain) planTable(sets).forEach(ctx.out);
    return errors.length ? EXIT.failed : EXIT.ok;
  },
};
