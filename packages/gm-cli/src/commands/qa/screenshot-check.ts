import { resolve } from 'node:path';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { checkScreenshots } from '../../screenshot-freshness.js';

export const command: GmCommand = {
  name: 'qa screenshot-check',
  summary: 'fail when a shown screenshot is older than its game’s last publish',
  usage: '--ledger <publish ledger> [--inventory <screenshots.json>]',
  flags: {
    ledger: { type: 'string', help: 'publish ledger JSONL' },
    inventory: { type: 'string', help: 'screenshot inventory (default apps/site/screenshots.json)' },
  },
  async run(ctx, args, flags) {
    if (args.length || typeof flags.ledger !== 'string')
      throw new UsageError('ledger is required', 'gm help qa screenshot-check');
    const inventory = typeof flags.inventory === 'string' ? flags.inventory : 'apps/site/screenshots.json';
    const failures = checkScreenshots(resolve(ctx.cwd, inventory), resolve(ctx.cwd, flags.ledger));
    for (const failure of failures) ctx.err(failure);
    if (failures.length) return EXIT.failed;
    ctx.out('listed screenshots are current');
    return EXIT.ok;
  },
};
