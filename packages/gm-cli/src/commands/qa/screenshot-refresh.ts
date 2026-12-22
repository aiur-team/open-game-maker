import { resolve } from 'node:path';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import {
  checkLiveScreenshots,
  DEFAULT_SCREENSHOT_INVENTORY,
  hasCurrentCapture,
  readScreenshotInventory,
  withoutUrls,
} from '../../screenshot-freshness.js';
import { captureHostedScreenshot, ScreenshotSessionError } from '../../screenshot-host-capture.js';
import { listedScreenshotBuilds, screenshotBuilds } from '../../screenshot-live.js';

export const command: GmCommand = {
  name: 'qa screenshot-refresh',
  summary: 'recapture listed games from the serving build and flag stale site screenshots',
  usage: '--out <private directory> [--inventory <screenshots.json>]',
  flags: {
    out: { type: 'string', help: 'private screenshot root' },
    inventory: { type: 'string', help: 'screenshot inventory (default apps/site/screenshots.json)' },
  },
  async run(ctx, args, flags) {
    if (args.length || typeof flags.out !== 'string')
      throw new UsageError('private output directory is required', 'gm help qa screenshot-refresh');
    const root = resolve(ctx.cwd, flags.out);
    const inventory = resolve(
      ctx.cwd,
      typeof flags.inventory === 'string' ? flags.inventory : DEFAULT_SCREENSHOT_INVENTORY,
    );
    const shots = readScreenshotInventory(inventory);
    const targets = await screenshotBuilds(ctx, shots, shots.captureGames);
    const failures = checkLiveScreenshots(inventory, listedScreenshotBuilds(targets));
    for (const slug of shots.captureGames ?? []) {
      if (!targets.has(slug)) failures.push(`${slug}: no serving build for private screenshot capture`);
    }
    for (const failure of failures) ctx.err(failure);
    let failed = failures.length > 0;
    for (const [slug, { build, gameId, listed }] of targets) {
      try {
        if (hasCurrentCapture(root, slug, build)) continue;
        await captureHostedScreenshot(ctx, root, slug, gameId, build, listed);
        ctx.out(`captured ${slug} ${build.id}`);
      } catch (error) {
        ctx.err(`${slug}: ${withoutUrls(String(error))}`);
        if (error instanceof ScreenshotSessionError) return EXIT.host;
        failed = true;
      }
    }
    return failed ? EXIT.failed : EXIT.ok;
  },
};
