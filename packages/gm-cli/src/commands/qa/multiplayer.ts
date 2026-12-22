import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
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
import { PHONE_SCALE } from '../../qa-multiplayer-record.js';
import type { QaBrowser } from '../../qa-multiplayer-types.js';

/** The second player's browser: another one here, or the one that a server on another machine runs. */
async function playerBrowser(ctx: GmContext, args: readonly string[], address: unknown): Promise<QaBrowser> {
  const verify = await import('@ogm/gm-verify');
  if (typeof address !== 'string') return verify.launch(ctx.config.verifySoftwareGl, false, true, args);
  try {
    return await verify.connectBrowser(address);
  } catch {
    // The address is a secret, and Playwright repeats it in its error.
    throw new UsageError(
      "cannot reach the second player's browser",
      'check that its server runs this Playwright version',
    );
  }
}

export const command: GmCommand = {
  name: 'qa multiplayer',
  summary: 'play a two-account match and save a side-by-side clip and assertions',
  usage:
    '--origin <local-or-tailnet-origin> --game <slug> --journey <file> [--rematch] [--reload] [--player-browser <address>] [--out shots/qa]',
  flags: {
    ...outFlag,
    origin: { type: 'string', help: 'local or tailnet app origin' },
    game: { type: 'string', help: 'game slug' },
    journey: { type: 'string', help: 'game-specific multiplayer journey module' },
    rematch: { type: 'boolean', help: 'play a second match in the same room, for the other side to win' },
    reload: { type: 'boolean', help: "reload the second player's page during the match" },
    'player-browser': {
      type: 'string',
      help: "address of a Playwright browser server for the second player's browser",
    },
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
    const browserArgs = [
      `--proxy-server=${proxy.url}`,
      '--proxy-bypass-list=<-loopback>',
      '--disable-quic',
      '--disable-http2',
      '--disable-features=LocalNetworkAccessChecks',
      `--force-device-scale-factor=${PHONE_SCALE}`,
    ];
    let result;
    try {
      result = await withBrowser(
        ctx,
        async (browser) => {
          const player = await playerBrowser(ctx, browserArgs, flags['player-browser']);
          try {
            return await qaMultiplayer([browser, player], {
              origin,
              slug: flags.game as string,
              states,
              out: outDir(ctx, flags),
              journey,
              blocked,
              proxy: proxy.url,
              accountDomain,
              publicOrigins,
              remote: flags['player-browser'] !== undefined,
              rematch: flags.rematch === true,
              reload: flags.reload === true,
            });
          } finally {
            await player.close();
          }
        },
        browserArgs,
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
