import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { cardFailures, cardList } from '../../qa-cards-check.js';
import { runCardsCheck, type CardsResult } from '../../qa-cards-run.js';
import { matchesConfiguredOrigin } from '../../qa-games-cache.js';
import { transferLine, watchTransfer, type QaTransfer } from '../../qa-transfer.js';
import { readEnvFile } from '../publish/index.js';

/*
 * 2026-11-23: on Kevin's iPhone the games list showed each card's logo, then blanked it (#1312). This opens the
 * production list in WebKit at 390x844 with the given cards and checks every thumbnail and logo shows and stays.
 */
export const command: GmCommand = {
  name: 'qa cards-check',
  summary: 'show the games list in WebKit at 390x844; every card thumbnail and logo must load and stay visible',
  usage: '[<cards.json>] --app <app origin> --out <dir> [--hold 5] [--load 30]',
  example: 'qa cards-check --app https://app.example --out assets-local/review/app/cards-check',
  flags: {
    app: { type: 'string', help: 'the app origin' },
    out: { type: 'string', help: 'cards-check.json and a still of the list' },
    hold: { type: 'number', default: 5, help: 'seconds each card must keep its art' },
    load: { type: 'number', default: 30, help: 'seconds a card may take to show its art' },
  },
  async run(ctx, args, flags) {
    if (args.length > 1) throw new UsageError('at most one cards file', 'gm help qa cards-check');
    const app = typeof flags.app === 'string' ? flags.app.replace(/\/$/u, '') : '';
    if (!URL.canParse(app) || !/^https?:$/u.test(new URL(app).protocol))
      throw new UsageError('--app must be an http(s) origin', 'gm help qa cards-check');
    if (typeof flags.out !== 'string') throw new UsageError('--out is required', 'gm help qa cards-check');
    const holdMs = (flags.hold as number) * 1000;
    const loadMs = (flags.load as number) * 1000;
    if (!(holdMs > 0 && loadMs > 0))
      throw new UsageError('--hold and --load must be positive', 'gm help qa cards-check');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    // The QA session cookie goes only to the configured app.
    if (!matchesConfiguredOrigin(app, qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir })))
      throw new UsageError('--app must match the QA app origin (the tailnet preview)', 'gm help qa cards-check');
    const qa = readEnvFile(join(envDir, 'qa.env'));
    if (!(qa.OGM_QA_SESSION_COOKIE_NAME && qa.OGM_QA_SESSION_COOKIE)) {
      ctx.err(`qa cards-check: missing the QA session in ${envDir}/qa.env; run ops/bin/ogm-qa-session`);
      return EXIT.failed;
    }
    /* Without a file, use the QA account's own list with authenticated app-origin card media. */
    let body: string;
    if (args[0]) body = readFileSync(resolve(ctx.cwd, args[0]), 'utf8');
    else {
      const response = await fetch(`${app}/api/v1/games`, {
        headers: { cookie: `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        ctx.err(`qa cards-check: the app answered ${response.status} for the QA account's games`);
        return EXIT.failed;
      }
      body = await response.text();
    }
    const games = cardList(JSON.parse(body) as unknown);
    const out = resolve(ctx.cwd, flags.out);
    mkdirSync(out, { recursive: true });

    const verify = await import('@ogm/gm-verify');
    const browser = await verify.launchWebkit();
    let run: CardsResult;
    let transfer: QaTransfer;
    const errors: string[] = [];
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        serviceWorkers: 'block',
      });
      const readTransfer = watchTransfer(context);
      await context.addCookies([{ name: qa.OGM_QA_SESSION_COOKIE_NAME, value: qa.OGM_QA_SESSION_COOKIE, url: app }]);
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message.slice(0, 300)));
      run = await runCardsCheck(page, app, { body, games, loadMs, holdMs });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: join(out, 'cards.png'), timeout: 60_000 }).catch(() => undefined);
      transfer = await readTransfer();
    } finally {
      await browser.close();
    }
    const failures = cardFailures(run.parts, loadMs, games.length, run.inconclusive);
    writeFileSync(
      join(out, 'cards-check.json'),
      `${JSON.stringify({ viewport: '390x844', failures, parts: run.parts, errors, transfer }, null, 2)}\n`,
    );
    const shown = relative(ctx.cwd, out) || '.';
    if (ctx.json) printJson(ctx, { verdict: failures.length ? 'fail' : 'pass', out: shown, failures, transfer });
    else {
      for (const line of failures) ctx.out(`fail: ${line}`);
      ctx.out(transferLine(transfer));
      ctx.out(`${failures.length ? 'fail' : 'pass'}: ${run.parts.length} card images; report in ${shown}`);
    }
    return failures.length ? EXIT.failed : EXIT.ok;
  },
};
