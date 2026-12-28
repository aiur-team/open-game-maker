import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { qaAppCookie } from '../../qa-app-routes.js';
import { EDITOR_SIZES } from '../../qa-editor-plan.js';
import { matchesConfiguredOrigin } from '../../qa-games-cache.js';
import { printJson } from '../../context.js';
import { readEnvFile } from '../publish/index.js';

const HELP = 'gm help qa editor';

export const command: GmCommand = {
  name: 'qa editor',
  summary:
    'walk the whole editor of a game: change, save, play and undo in every category, at phone, iPad and desktop sizes',
  usage:
    '[--game <id, slug or title>] [--app <app origin>] [--size phone|sideways|ipad|desktop] [--only <category>] [--send-chat] [--wait <seconds>] [--out <dir>]',
  example: 'qa editor --game goblin-cellar',
  flags: {
    game: { type: 'string', help: 'a game the QA account may edit (default: OGM_QA_GAME_ID of qa.env)' },
    app: { type: 'string', help: 'the QA app origin (default: the tailnet preview)' },
    size: { type: 'string', help: 'only this screen size (default: all four)' },
    only: { type: 'string', help: 'only this category, chip ("Sound > Music"), Catalogue, Chat or Back' },
    'send-chat': { type: 'boolean', help: 'send one real chat message; its answer spends energy (default: off)' },
    wait: { type: 'string', help: 'how long the game may take to open or to follow a change (default: 60)' },
    out: { type: 'string', help: 'private evidence directory (default: assets-local/review/app/editor/<run>)' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('unexpected argument', HELP);
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const configured = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir });
    const app = typeof flags.app === 'string' ? flags.app : configured;
    if (!matchesConfiguredOrigin(app, configured))
      throw new UsageError('--app must match the QA app origin (the tailnet preview)', HELP);
    const origin = new URL(app).origin;
    const sizes = EDITOR_SIZES.filter(({ id }) => flags.size === undefined || id === flags.size);
    if (sizes.length === 0) throw new UsageError('--size must be phone, sideways, ipad or desktop', HELP);
    const wait = Number(flags.wait ?? 60);
    if (!(wait >= 5 && wait <= 600)) throw new UsageError('--wait must be 5 to 600 seconds', HELP);
    const qa = readEnvFile(join(envDir, 'qa.env'));
    const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = qa;
    const expired = qa.OGM_QA_SESSION_EXPIRES && !(Date.parse(qa.OGM_QA_SESSION_EXPIRES) > Date.now());
    if (!name || !value || expired) {
      ctx.err('qa editor: the QA session is missing or expired (qa.env)');
      return EXIT.timeout;
    }
    const wanted = (flags.game as string | undefined) ?? qa.OGM_QA_GAME_ID;
    if (!wanted) throw new UsageError('--game is required: qa.env names no game', HELP);
    const out = resolve(
      ctx.cwd,
      (flags.out as string | undefined) ?? join('assets-local/review/app/editor', randomUUID()),
    );

    const [{ withGamesCacheBrowser }, { findGame }, { checkEditor }] = await Promise.all([
      import('../../qa.js'),
      import('../../qa-game-load.js'),
      import('../../qa-editor.js'),
    ]);
    const result = await withGamesCacheBrowser(ctx, async (browser) => {
      const context = await browser.newContext();
      await context.addCookies([qaAppCookie(origin, name, value)]);
      const page = await context.newPage();
      /* Any page of the app's own address will do for reading the games list; this one starts nothing. */
      await page.goto(`${origin}/api/v1/games`);
      const { id } = await findGame(page, wanted);
      await context.close();
      return checkEditor(browser, {
        origin,
        gameId: id,
        cookie: { name, value },
        out,
        sizes,
        root: ctx.cwd,
        waitMs: wait * 1000,
        log: (line) => ctx.err(line),
        ...(typeof flags.only === 'string' ? { only: flags.only } : {}),
        ...(flags['send-chat']
          ? { prompt: `Editor check ${randomUUID().slice(0, 8)}: answer with the word ready and change nothing.` }
          : {}),
      });
    });
    const { title, passed, failed, notCovered } = result;
    if (ctx.json) printJson(ctx, { ...result, out });
    else
      ctx.out(
        `${title}: ${passed} passed, ${failed} failed, ${notCovered} not covered. Report: ${join(out, 'report.md')}`,
      );
    return failed > 0 || passed === 0 ? EXIT.failed : EXIT.ok;
  },
};
