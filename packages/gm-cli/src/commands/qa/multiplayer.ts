import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { outDir, outFlag, withBrowser } from '../../qa.js';
import {
  loadMultiplayerJourney,
  multiplayerOrigin,
  multiplayerPublicOrigins,
  qaAccountDomain,
  sessionPaths,
} from '../../qa-multiplayer-config.js';
import { qaMultiplayer } from '../../qa-multiplayer.js';
import { startMultiplayerProxy } from '../../qa-multiplayer-proxy.js';

export const command: GmCommand = {
  name: 'qa multiplayer',
  summary: 'play a two-account match and save a side-by-side clip and assertions',
  usage: '--origin <local-or-tailnet-origin> --game <slug> --journey <file> [--out shots/qa]',
  flags: {
    ...outFlag,
    origin: { type: 'string', help: 'local or tailnet app origin' },
    game: { type: 'string', help: 'game slug' },
    journey: { type: 'string', help: 'game-specific multiplayer journey module' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('unexpected positional argument', 'gm help qa multiplayer');
    if (typeof flags.game !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(flags.game))
      throw new UsageError('--game must be a game slug', 'gm help qa multiplayer');
    if (typeof flags.journey !== 'string') throw new UsageError('--journey is required', 'gm help qa multiplayer');
    const env = ctx.env ?? {};
    const origin = multiplayerOrigin(flags.origin, env, ctx.home);
    const states = sessionPaths(env, ctx.cwd);
    const accountDomain = qaAccountDomain(env);
    const journey = await loadMultiplayerJourney(flags.journey, ctx.cwd);
    const blocked = { count: 0 };
    const publicOrigins = multiplayerPublicOrigins(env, ctx.home);
    const proxy = await startMultiplayerProxy(blocked, publicOrigins);
    let result;
    try {
      result = await withBrowser(
        ctx,
        (browser) =>
          qaMultiplayer(browser, {
            origin,
            slug: flags.game as string,
            states,
            out: outDir(ctx, flags),
            journey,
            blocked,
            proxy: proxy.url,
            accountDomain,
          }),
        [
          `--proxy-server=${proxy.url}`,
          '--proxy-bypass-list=<-loopback>',
          '--disable-quic',
          '--disable-http2',
          '--disable-features=LocalNetworkAccessChecks',
        ],
      );
    } finally {
      await proxy.close();
    }
    if (ctx.json) printJson(ctx, result);
    else {
      for (const check of result.checks)
        ctx.out(
          `${check.ok ? 'pass' : 'FAIL'} ${check.name} (${check.ms}ms)${check.detail ? `: ${check.detail}` : ''}`,
        );
      ctx.out(`${result.verdict} ${result.out}/report.json`);
    }
    return result.verdict === 'pass' ? EXIT.ok : EXIT.failed;
  },
};
