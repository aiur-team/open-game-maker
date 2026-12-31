import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { checkPort } from '../../port-check.js';
import { checkGameLocation } from './index.js';

export const command: GmCommand = {
  name: 'check port',
  summary: 'check whether an imported game’s port record lets its stage end, and name what is still open',
  usage: '[--json]',
  example: 'check port',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help check port');
    const report = checkPort(checkGameLocation(ctx.cwd).game);
    const ok = report.problems.length === 0;
    if (ctx.json) ctx.out(JSON.stringify({ ok, ...report }));
    else {
      report.problems.forEach(ctx.err);
      if (ok) ctx.out(`stage ${report.stage}: passed`);
      if (ok && report.open.length > 0) ctx.out(`still open: ${report.open.join(', ')}`);
    }
    return ok ? EXIT.ok : EXIT.failed;
  },
};
