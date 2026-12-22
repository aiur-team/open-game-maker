import { resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { outDir, outFlag, withBrowser } from '../../qa.js';
import {
  loadMultiplayerJourney,
  multiplayerOrigin,
  multiplayerPublicOrigins,
  qaAccountDomain,
  qaRoles,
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
    '--origin <local-or-tailnet-origin> --game <slug> --journey <file> [--rematch] [--reload] [--players <n> --room-file <file> [--join]] [--player-browser <address>] [--out shots/qa]',
  flags: {
    ...outFlag,
    origin: { type: 'string', help: 'local or tailnet app origin' },
    game: { type: 'string', help: 'game slug' },
    journey: { type: 'string', help: 'game-specific multiplayer journey module' },
    rematch: { type: 'boolean', help: 'play a second match in the same room, for the other side to win' },
    reload: { type: 'boolean', help: "reload the second player's page during the match" },
    roles: { type: 'string', default: 'maker,player', help: 'the fixed QA accounts that play on this machine' },
    players: { type: 'number', help: 'everyone in the room, when another machine runs some of them' },
    'room-file': { type: 'string', help: 'private file for the room code: the host writes it, --join waits for it' },
    join: { type: 'boolean', help: 'join the room another machine creates, instead of creating one' },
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
    const roles = qaRoles(flags.roles);
    const players = typeof flags.players === 'number' ? flags.players : roles.length;
    if (!Number.isInteger(players) || players < 2 || players > 4 || players < roles.length)
      throw new UsageError('--players must count everyone in the room, 2 to 4', 'gm help qa multiplayer');
    if ((flags.join === true || players > roles.length) && typeof flags['room-file'] !== 'string')
      throw new UsageError('--room-file is required when two machines share a room', 'gm help qa multiplayer');
    const states = sessionPaths(env, ctx.cwd, roles);
    const accountDomain = qaAccountDomain(env);
    const journey = await loadMultiplayerJourney(flags.journey, ctx.cwd);
    const blocked = { count: 0 };
    const publicOrigins = multiplayerPublicOrigins(env, ctx.home);
    const proxy = await startMultiplayerProxy(blocked, publicOrigins);
    // Every player waits for the slowest, and the joining machine is the slower one: spare it the sharp recording.
    const scale = flags.join === true ? 1 : PHONE_SCALE;
    const browserArgs = [
      `--proxy-server=${proxy.url}`,
      '--proxy-bypass-list=<-loopback>',
      '--disable-quic',
      '--disable-http2',
      '--disable-features=LocalNetworkAccessChecks',
      `--force-device-scale-factor=${scale}`,
    ];
    let result;
    try {
      result = await withBrowser(
        ctx,
        async (browser) => {
          const others: QaBrowser[] = [];
          try {
            while (others.length < roles.length - 1)
              others.push(await playerBrowser(ctx, browserArgs, flags['player-browser']));
            return await qaMultiplayer([browser, ...others], {
              origin,
              slug: flags.game as string,
              roles,
              states,
              scale,
              out: outDir(ctx, flags),
              journey,
              blocked,
              proxy: proxy.url,
              accountDomain,
              publicOrigins,
              remote: flags['player-browser'] !== undefined,
              rematch: flags.rematch === true,
              reload: flags.reload === true,
              players,
              join: flags.join === true,
              ...(typeof flags['room-file'] === 'string' ? { roomFile: resolve(ctx.cwd, flags['room-file']) } : {}),
            });
          } finally {
            for (const other of others) await other.close();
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
