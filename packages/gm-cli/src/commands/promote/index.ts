import { homedir } from 'node:os';
import { join } from 'node:path';

import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { readEnvFile } from '../publish/index.js';

// Studio -> prod promotion of an approved game version (#3321). The studio API lists the releases `gm publish` made
// with the CDN manifest each build uploaded and HEAD-verified (#3307), and hands out what prod needs to play one: its
// rows, its design and that manifest (#3723). Prod checks the files on the games Worker and makes the version live in one
// step. The key `<game>:<version>:<manifestSha>` makes a retry a no-op.
// The studio's API brings every live version to prod by itself (#4519). Without `--version` or `--rollback` this only
// asks it to do that now and waits, so a script that promotes after a publish can't race with it.

type Release = { version: string; buildId: string; notes: string; manifestSha: string | null };
type Promotion = { version: string; manifestSha: string; notes: string };
type Target = { version: string; manifestSha: string; notes: string };
type Players = { state: string; version?: string; reason?: string };

const NOT_LIVE: Record<string, string> = {
  here: 'the versions of this game do not go to prod (private, coming soon, a test game, or no release that passed)',
  held: 'prod was put back to an earlier version by hand; bring this one back with --version',
  unknown_version: 'prod serves a version that this studio does not know; send this one with --version',
  unreachable: 'prod does not answer',
  files: 'its files are not on the CDN',
};

const ATTEMPTS = 3;

async function call(url: string, init: RequestInit, what: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) }).catch(() => null);
    // Retry only what may be transient; the request is idempotent, so a lost answer is safe to send again.
    if ((!response || response.status >= 500) && attempt < ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
      continue;
    }
    if (!response) throw new CommandError(`${what}: no answer`);
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    if (!response.ok)
      throw new CommandError(`${what}: ${response.status} ${[body.error, body.message].filter(Boolean).join(': ')}`);
    return body;
  }
}

function settings(ctx: GmContext, flags: Record<string, unknown>) {
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const file = readEnvFile(join(envDir, 'api.env'));
  const value = (name: string) => ctx.env?.[name] || file[name] || '';
  const studio =
    (flags.api as string | undefined) || (value('OGM_API_PORT') && `http://127.0.0.1:${value('OGM_API_PORT')}`);
  const missing = ['OGM_INTERNAL_TOKEN', 'OGM_PROD_API_URL', 'OGM_PROMOTION_TOKEN'].filter((name) => !value(name));
  if (!studio) missing.unshift('OGM_API_PORT');
  if (missing.length) throw new UsageError(`missing ${missing.join(', ')}`, `set them in ${join(envDir, 'api.env')}`);
  return {
    studio: studio.replace(/\/+$/u, ''),
    internalToken: value('OGM_INTERNAL_TOKEN'),
    prod: value('OGM_PROD_API_URL').replace(/\/+$/u, ''),
    promotionToken: value('OGM_PROMOTION_TOKEN'),
  };
}

/** Which version to promote: `--rollback` the newest promotion before the live one, else the release named by `--version`. */
export function pickTarget(
  releases: readonly Release[],
  history: readonly Promotion[],
  options: { version?: string; rollback?: boolean },
): Target {
  if (options.rollback) {
    const live = history[0];
    // By version: a saved setting makes a version of the same build, with the same manifest.
    const previous = live && history.find((row) => row.version !== live.version);
    if (!previous)
      throw new CommandError('nothing to roll back to: prod has no earlier promotion; pick one with --version');
    return previous;
  }
  const release = releases.find((row) => row.version === options.version);
  if (!release) throw new CommandError(`no release ${options.version}`);
  if (!release.manifestSha)
    throw new CommandError(
      `release ${release.version} is not verified on the CDN; publish it with the CDN configured (gm publish)`,
    );
  return { version: release.version, manifestSha: release.manifestSha, notes: release.notes };
}

export const command: GmCommand = {
  name: 'promote',
  summary: 'make prod serve a published game version once its CDN upload is verified; --rollback restores the last one',
  usage: '<slug> [--version <v>] [--rollback] [--ticket <n>] [--api <url>]',
  example: 'promote blobs --version 1.4.0',
  flags: {
    version: { type: 'string', help: 'release to promote (default the live one of the studio)' },
    rollback: { type: 'boolean', default: false, help: 'promote the version prod served before the live one' },
    ticket: { type: 'number', help: "the creator-edit ticket, to record the stage clock's promoted time" },
    api: { type: 'string', help: 'studio API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('gm promote takes one game slug', 'gm promote <slug>');
    if (flags.rollback && flags.version) throw new UsageError('--rollback picks its own version', 'drop --version');
    const ticket = flags.ticket as number | undefined;
    if (ticket !== undefined && !(Number.isSafeInteger(ticket) && ticket > 0))
      throw new UsageError('--ticket takes an issue number', 'gm promote <slug> --ticket 12');
    const env = settings(ctx, flags);
    const internal = { 'x-ogm-internal': env.internalToken };
    const prodAuth = { authorization: `Bearer ${env.promotionToken}` };
    const game = `${env.studio}/internal/operator/games/${encodeURIComponent(args[0]!)}`;

    const stage = async (version: string) => {
      if (ticket === undefined) return;
      await call(
        `${game}/promotions/promoted`,
        {
          method: 'POST',
          headers: { ...internal, 'content-type': 'application/json' },
          body: JSON.stringify({ ticket, version }),
        },
        'studio stage clock',
      );
    };
    if (!flags.version && !flags.rollback) {
      const { gameId, players } = (await call(`${game}/promote`, { method: 'POST', headers: internal }, 'studio')) as {
        gameId: string;
        players: Players;
      };
      if (players.state !== 'live')
        throw new CommandError(`not promoted: ${NOT_LIVE[players.reason ?? players.state] ?? players.state}`);
      await stage(players.version!);
      if (ctx.json) printJson(ctx, { gameId, liveVersion: { version: players.version } });
      else ctx.out(`${args[0]}: prod serves ${players.version}`);
      return EXIT.ok;
    }

    const { gameId, releases } = (await call(`${game}/promotion-releases`, { headers: internal }, 'studio')) as {
      gameId: string;
      releases: Release[];
    };
    const { history } = (await call(
      `${env.prod}/internal/promotions?gameId=${encodeURIComponent(gameId)}`,
      { headers: prodAuth },
      'prod',
    )) as { history: Promotion[] };
    const target = pickTarget(releases, history, {
      version: flags.version as string | undefined,
      rollback: flags.rollback === true,
    });
    // Prod kept what came with a version it served before, so going back needs nothing from the studio.
    const bundle =
      flags.rollback === true
        ? undefined
        : await call(
            `${game}/promotion-bundle?version=${encodeURIComponent(target.version)}`,
            { headers: internal },
            'studio',
          );
    const result = (await call(
      `${env.prod}/internal/promotions`,
      {
        method: 'POST',
        headers: { ...prodAuth, 'content-type': 'application/json' },
        body: JSON.stringify({
          gameId,
          version: target.version,
          manifestSha: target.manifestSha,
          notes: target.notes,
          idempotencyKey: `${gameId}:${target.version}:${target.manifestSha}`,
          bundle,
        }),
      },
      'prod',
    )) as { changed: boolean; liveVersion: Promotion };
    await stage(target.version);
    if (ctx.json) printJson(ctx, { gameId, ...result });
    else ctx.out(`${args[0]}: prod ${result.changed ? 'now serves' : 'already served'} ${result.liveVersion.version}`);
    return EXIT.ok;
  },
};
