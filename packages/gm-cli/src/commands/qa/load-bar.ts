import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { withGamesCacheBrowser, withWebkit } from '../../qa.js';
import { findGame } from '../../qa-game-load.js';
import { judgeLoadBar, LOAD_BAR_MIN_MOVE_MS, recordLoadBar, type LoadBarSample } from '../../qa-load-bar.js';
import { readEnvFile } from '../publish/index.js';

const LOAD_TIMEOUT_MS = 120_000;
const POLL_MS = 250;

export const command: GmCommand = {
  name: 'qa load-bar',
  summary: 'open a game in the signed-in app at phone size and fail when its loading bar does not move',
  usage: '--game <slug> [--role maker|player|admin|owner] [--browser webkit|chromium] [--out <dir>] [--json]',
  example: 'qa load-bar --game house-of-loki --role admin --out shots/qa/load-bar',
  flags: {
    game: { type: 'string', help: 'game slug to open' },
    role: { type: 'string', default: 'maker', help: 'QA account whose session (qa-health-<role>.env) opens the game' },
    browser: { type: 'string', default: 'webkit', help: 'webkit (the iPhone engine, default) or chromium' },
    out: { type: 'string', default: 'shots/qa/load-bar', help: 'bar samples (load-bar.json) and the load clip' },
  },
  async run(ctx, args, flags) {
    const game = flags.game;
    const engine = flags.browser;
    if (args.length || typeof game !== 'string' || !game)
      throw new UsageError('provide --game <slug>', 'gm qa load-bar --game house-of-loki');
    const role = flags.role as string;
    if (!['maker', 'player', 'admin', 'owner'].includes(role))
      throw new UsageError('--role is maker, player, admin or owner', 'gm help qa load-bar');
    if (engine !== 'webkit' && engine !== 'chromium')
      throw new UsageError('--browser is webkit or chromium', 'gm help qa load-bar');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const origin = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir });
    if (!origin)
      throw new UsageError(
        'no QA app origin is configured',
        'set OGM_QA_APP_ORIGIN or OGM_WEB_PREVIEW_ORIGIN in web.env',
      );
    const sessionFile = join(envDir, `qa-health-${role}.env`);
    const qa = readEnvFile(sessionFile);
    if (!qa.OGM_QA_SESSION_COOKIE_NAME || !qa.OGM_QA_SESSION_COOKIE) {
      ctx.err(`qa load-bar: missing the ${role} QA session in ${sessionFile}; run ops/bin/ogm-qa-health-sessions`);
      return EXIT.failed;
    }
    if (qa.OGM_QA_SESSION_EXPIRES && Date.parse(qa.OGM_QA_SESSION_EXPIRES) <= Date.now()) {
      ctx.err(`qa load-bar: the ${role} QA session expired; run ops/bin/ogm-qa-health-sessions --renew`);
      return EXIT.failed;
    }
    const out = resolve(ctx.cwd, flags.out as string);
    mkdirSync(out, { recursive: true });

    const open = engine === 'webkit' ? withWebkit : withGamesCacheBrowser;
    const samples = await open(ctx, async (browser) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        recordVideo: { dir: out, size: { width: 390, height: 844 } },
      });
      try {
        await context.addCookies([
          { name: qa.OGM_QA_SESSION_COOKIE_NAME!, value: qa.OGM_QA_SESSION_COOKIE!, url: origin },
        ]);
        await context.addInitScript(recordLoadBar);
        const page = await context.newPage();
        await page.goto(`${origin}/games`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
        const { id: gameId } = await findGame(page, game);
        // ?test=1 exposes the frame's bridge state, so a layer that closes on a failed frame is told apart.
        await page.goto(new URL(`/g/${encodeURIComponent(gameId)}?test=1`, origin).href, {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        });
        const read = () => page.evaluate(() => (window as unknown as { __ogmLoadBar: LoadBarSample[] }).__ogmLoadBar);
        const deadline = Date.now() + LOAD_TIMEOUT_MS;
        let current = await read();
        while (Date.now() < deadline && judgeLoadBar(current).durationMs === null) {
          await page.waitForTimeout(POLL_MS);
          current = await read();
        }
        await page.waitForTimeout(1_000);
        return current;
      } finally {
        await context.close();
      }
    });

    const result = judgeLoadBar(samples);
    writeFileSync(
      join(out, 'load-bar.json'),
      `${JSON.stringify({ game, browser: engine, ...result, samples }, null, 2)}\n`,
    );
    if (ctx.json) printJson(ctx, { game, browser: engine, out, minMoveMs: LOAD_BAR_MIN_MOVE_MS, ...result });
    else {
      if (result.failure) ctx.err(`fail: ${result.failure}`);
      ctx.out(
        `${result.verdict}: ${game} in ${engine}, bar ${result.values.join(' → ') || 'never shown'}${result.durationMs === null ? '' : ` over ${(result.durationMs / 1000).toFixed(1)} s`}; clip and samples in ${out}`,
      );
    }
    return result.verdict === 'pass' ? EXIT.ok : EXIT.failed;
  },
};
