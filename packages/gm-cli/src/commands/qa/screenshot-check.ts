import { resolve } from 'node:path';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import {
  checkLiveScreenshots,
  checkScreenshots,
  DEFAULT_SCREENSHOT_INVENTORY,
  readScreenshotInventory,
} from '../../screenshot-freshness.js';
import { listedScreenshotBuilds, screenshotBuilds } from '../../screenshot-live.js';

export const command: GmCommand = {
  name: 'qa screenshot-check',
  summary: 'fail when a shown screenshot is older than its game’s last publish',
  usage: '[--inventory <screenshots.json>] [--ledger <publish ledger>]',
  flags: {
    ledger: { type: 'string', help: 'offline publish-attempt ledger JSONL' },
    inventory: { type: 'string', help: 'screenshot inventory (default apps/site/screenshots.json)' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('unexpected screenshot-check argument', 'gm help qa screenshot-check');
    const inventory = resolve(
      ctx.cwd,
      typeof flags.inventory === 'string' ? flags.inventory : DEFAULT_SCREENSHOT_INVENTORY,
    );
    let failures: string[];
    if (typeof flags.ledger === 'string') {
      failures = checkScreenshots(inventory, resolve(ctx.cwd, flags.ledger));
    } else {
      const targets = await screenshotBuilds(ctx, readScreenshotInventory(inventory));
      failures = checkLiveScreenshots(inventory, listedScreenshotBuilds(targets));
    }
    for (const failure of failures) ctx.err(failure);
    if (failures.length) return EXIT.failed;
    ctx.out('listed screenshots are current');
    return EXIT.ok;
  },
};
