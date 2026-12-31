import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { commitEnvFile } from '../../commit-env.js';
import { printJson } from '../../context.js';
import { renderSplitReport } from '../../game-split/report.js';
import { splitGame, type SplitOptions } from '../../game-split/split.js';
import { readFacts } from '../../publish-facts.js';
import { publishChildEnv } from '../../publish-sandbox.js';
import { hostEnv, readEnvFile, request } from '../publish/index.js';

type Game = Pick<SplitOptions, 'gameId' | 'publishedSha' | 'privateInstance'> & { checkout: string };

async function registeredGame(slug: string, env: ReturnType<typeof hostEnv>, home: string): Promise<Game> {
  if (!env.OGM_API_PORT || !env.OGM_INTERNAL_TOKEN)
    throw new UsageError('the host API is not configured', 'pass --game-id and --source');
  const facts = await readFacts(`http://127.0.0.1:${env.OGM_API_PORT}`, env.OGM_INTERNAL_TOKEN, slug, request, home);
  if (facts.repoPath !== `games/${slug}`)
    throw new UsageError(`${slug} is not registered in a shared repository`, 'check the slug');
  return {
    gameId: facts.gameId,
    publishedSha: facts.publishedBuildSha,
    privateInstance: facts.listed && facts.instanceAudience === 'private',
    checkout: facts.checkout,
  };
}

/** The list the commit service uses, as for `gm publish --check`. */
function hostBlocklist(ctx: GmContext, home: string): string {
  const folder = ctx.env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env');
  const commit = readEnvFile(commitEnvFile(folder));
  return commit.OGM_BLOCKLIST_FILE || join(commit.OGM_DATA_DIR || home, 'blocklist.txt');
}

async function split(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  const slug = args[0];
  if (args.length !== 1 || !slug || slug.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug))
    throw new UsageError('an existing game slug is required', 'gm help games split');
  const text = (name: string) => (typeof flags[name] === 'string' ? (flags[name] as string) : undefined);
  const home = ctx.home ?? homedir();
  const env = hostEnv(ctx, home);
  const gameId = text('game-id');
  if (gameId && !/^[A-Za-z0-9_-]+$/u.test(gameId)) throw new UsageError('invalid --game-id', 'gm help games split');
  const newRepo = text('repo');
  if (!newRepo || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u.test(newRepo))
    throw new UsageError('--repo <owner/name> is required', 'gm help games split');
  const game: Game = gameId
    ? { gameId, publishedSha: null, privateInstance: false, checkout: '' }
    : await registeredGame(slug, env, home);
  const source = text('source') ?? game.checkout;
  if (!source) throw new UsageError('no checkout of the shared repository', 'pass --source <checkout>');
  const out = resolve(ctx.cwd, text('out') ?? join(home, '.cache', 'ogm', 'game-split'));
  const assetsRoot = ctx.assetsRoot ?? env.OGM_ASSETS_ROOT ?? null;
  const blobRoot = ctx.blobRoot ?? env.OGM_BLOB_ROOT;
  const { report, directory } = await splitGame({
    ...{ slug, newRepo, out, assetsRoot, gameId: game.gameId },
    ...{ publishedSha: game.publishedSha, privateInstance: game.privateInstance },
    source: resolve(ctx.cwd, source),
    core: resolve(ctx.cwd, text('core') ?? fileURLToPath(new URL('../../../../../', import.meta.url))),
    blocklistFile: ctx.blocklistFile ?? hostBlocklist(ctx, home),
    build: flags['skip-build'] !== true,
    apply: flags.apply === true,
    env: {
      ...publishChildEnv({ ...ctx.env, HOME: home }),
      ...(assetsRoot ? { OGM_ASSETS_ROOT: assetsRoot } : {}),
      ...(blobRoot ? { OGM_BLOB_ROOT: blobRoot } : {}),
    },
    say: (line) => ctx.err(line),
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${slug}-report.json`), `${JSON.stringify(report, null, 2)}\n`);
  if (ctx.json) printJson(ctx, report);
  else {
    for (const line of renderSplitReport(report)) ctx.out(line);
    ctx.out(
      directory ? `kept ${directory}; nothing was pushed or registered` : 'dry run: nothing was kept but the report',
    );
  }
  return EXIT.ok;
}

export const command: GmCommand = {
  name: 'games split',
  summary: 'prepare a repository of its own for a game in a shared one (dry run by default)',
  usage:
    '<slug> --repo <owner/name> [--apply] [--skip-build] [--source <checkout>] [--core <checkout>] [--game-id <id>] [--out <dir>]',
  example: 'gm games split lantern --repo studio/lantern',
  flags: {
    repo: { type: 'string', help: 'the repository the game will have' },
    source: { type: 'string', help: "checkout of the shared repository to clone from (default the game's own)" },
    core: { type: 'string', help: 'core checkout that has the pinned core commit (default this one)' },
    'game-id': { type: 'string', help: 'game id for the release commit map, instead of asking the API' },
    out: { type: 'string', help: 'where the report and the result go (default ~/.cache/ogm/game-split)' },
    'skip-build': { type: 'boolean', default: false, help: 'report without the core pin and the build comparison' },
    apply: { type: 'boolean', default: false, help: 'keep the repository and the release commit map as local files' },
  },
  run: split,
};
