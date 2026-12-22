import { homedir } from 'node:os';
import { join } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { checkAppRoute, qaAppCookie, type AppRoute } from '../../qa-app-routes.js';
import { qaBrowserCache, withBrowser } from '../../qa.js';
import { transferLine, watchTransfer } from '../../qa-transfer.js';
import { readEnvFile } from '../publish/index.js';

export const command: GmCommand = {
  name: 'qa app-routes',
  summary: 'check the signed-in QA account’s activity, resources and review screens',
  usage: '',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError(`unexpected argument ${args[0]}`, 'gm qa app-routes');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const qa = readEnvFile(join(envDir, 'qa.env'));
    const done = (code: number) => {
      ctx.out(`exit=${code} qa-app-routes`);
      return code;
    };
    let origin: URL;
    try {
      origin = new URL(qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir }, ctx.env?.OGM_APP_ORIGIN));
      if (
        !['http:', 'https:'].includes(origin.protocol) ||
        origin.pathname !== '/' ||
        origin.search ||
        origin.hash ||
        origin.username ||
        origin.password
      )
        throw new Error('not an origin');
    } catch {
      ctx.err('qa app-routes: the QA app origin must be an HTTP(S) origin and not the public app');
      return done(EXIT.failed);
    }
    if (!qa.OGM_QA_GAME_ID || !qa.OGM_QA_SESSION_COOKIE_NAME || !qa.OGM_QA_SESSION_COOKIE) {
      ctx.err('qa app-routes: missing QA game or session; run ops/bin/ogm-qa-session');
      return done(EXIT.failed);
    }
    if (qa.OGM_QA_SESSION_EXPIRES && !(Date.parse(qa.OGM_QA_SESSION_EXPIRES) > Date.now())) {
      ctx.err('qa app-routes: the QA session expired; run ops/bin/ogm-qa-session');
      return done(EXIT.failed);
    }
    try {
      const results = await withBrowser(ctx, async (browser) => {
        const { openQaContext } = await import('@ogm/gm-verify');
        const { context, cache } = await openQaContext(
          browser,
          { viewport: { width: 390, height: 844 }, hasTouch: true },
          qaBrowserCache(ctx, 'qa'),
        );
        const readTransfer = watchTransfer(context, cache);
        try {
          await context.addCookies([
            qaAppCookie(origin.origin, qa.OGM_QA_SESSION_COOKIE_NAME!, qa.OGM_QA_SESSION_COOKIE!),
          ]);
          const failures: string[] = [];
          for (const screen of ['activity', 'energy', 'review'] as const satisfies readonly AppRoute[]) {
            const page = await context.newPage();
            try {
              const screenFailures = await checkAppRoute(page, origin.origin, qa.OGM_QA_GAME_ID!, screen);
              failures.push(...screenFailures);
              if (
                screen === 'review' &&
                !screenFailures.length &&
                !(await page.locator('section[aria-label^="Preview for ticket "]').count())
              )
                ctx.out('qa app-routes: no preview cards available; playable preview not exercised');
            } finally {
              await page.close();
            }
          }
          return failures;
        } finally {
          ctx.out(`qa app-routes: ${transferLine(await readTransfer())}`);
          await context.close();
        }
      });
      for (const failure of results) ctx.err(`qa app-routes: ${failure}`);
      return done(results.length ? EXIT.failed : EXIT.ok);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'browser check failed';
      ctx.err(`qa app-routes: ${message.replaceAll(qa.OGM_QA_SESSION_COOKIE, '<redacted>')}`);
      return done(EXIT.failed);
    }
  },
};
