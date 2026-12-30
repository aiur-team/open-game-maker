import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { githubCheckoutRepository } from '@ogm/contracts';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { hostEnv, request } from '../publish/index.js';
import { checkDescription } from '../../description-check.js';

export const command: GmCommand = {
  name: 'games register',
  summary: 'register a game already in an instance repository',
  usage:
    '<slug> --repo <owner/repo> --folder <games/slug|.> --title <title> [--owner <user-id>] [--visibility <listed|private>] [--repo-visibility <public|private>] [--checkout <path>] [--api <url>] [--create-only] [--unreleased-named]',
  flags: {
    repo: { type: 'string', help: 'GitHub repository owner/name' },
    folder: { type: 'string', help: 'game folder in the repository; . for a standalone game at its root' },
    title: { type: 'string', help: 'game title' },
    owner: { type: 'string', help: 'app user id (default the instance owner)' },
    visibility: { type: 'string', help: 'listed or private' },
    'repo-visibility': { type: 'string', help: 'public or private (default read from GitHub)' },
    checkout: { type: 'string', help: 'repository checkout (default ~/games/<repo>)' },
    api: { type: 'string', help: 'API base URL' },
    'unreleased-named': {
      type: 'boolean',
      help: 'the owners know which versions and draft scenes everyone can read in the public repository',
    },
    'create-only': { type: 'boolean', help: 'refuse to update an existing registration' },
  },
  run: runRegistration,
};

function registrationPort(checkout: string, repository: string): number {
  let port: unknown;
  try {
    const origin = execFileSync('git', ['-C', checkout, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
    if (githubCheckoutRepository(origin) !== repository.toLowerCase()) throw new Error('origin does not match --repo');
    const config = parse(readFileSync(join(checkout, '.aiur', 'config'), 'utf8')) as { server?: { port?: unknown } };
    port = config.server?.port;
  } catch (error) {
    throw new UsageError(
      `cannot read the matching checkout's Aiur configuration: ${error instanceof Error ? error.message : String(error)}`,
      'pass --checkout <path>',
    );
  }
  if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535)
    throw new UsageError('Aiur configuration has no valid server port', 'set server.port in the checkout');
  return port as number;
}

/** Told at the registration, before the first review round of the game waits for it (#4549). */
export const repoUnreadable = (repository: string) =>
  `warning: the API's GitHub identity (OGM_INTAKE_GITHUB_TOKEN) cannot read the issues of ${repository}; give it the repository with Issues: read and write, or review rounds of this game will wait`;

export class RegistrationRejected extends CommandError {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`registration failed (HTTP ${status}): ${body}`);
  }
}

export async function runRegistration(
  ctx: GmContext,
  args: string[],
  flags: Record<string, unknown>,
  beforeWrite?: () => void | Promise<void>,
) {
  const repo = typeof flags.repo === 'string' ? /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(flags.repo) : null;
  if (args.length !== 1 || !repo || typeof flags.folder !== 'string' || typeof flags.title !== 'string')
    throw new UsageError('slug, repo, folder and title are required', 'gm help games register');
  // A standalone game (an imported fork) owns its whole repository; the API stores its path as ''.
  const path = flags.folder === '.' ? '' : flags.folder;
  if (path !== '' && path !== `games/${args[0]}`)
    throw new UsageError('folder must match the slug', 'use --folder games/<slug>, or . for a standalone game');
  if (flags.visibility !== undefined && flags.visibility !== 'private' && flags.visibility !== 'listed')
    throw new UsageError('invalid visibility', 'use listed or private');
  const repoFlag = flags['repo-visibility'];
  if (repoFlag !== undefined && repoFlag !== 'public' && repoFlag !== 'private')
    throw new UsageError('invalid repo visibility', 'use public or private');
  const home = ctx.home ?? homedir();
  const checkout = resolve(
    ctx.cwd,
    typeof flags.checkout === 'string' ? flags.checkout : join(home, 'games', repo[2]!),
  );
  const port = registrationPort(checkout, `${repo[1]}/${repo[2]}`);
  const gameDirectory = path === '' ? (overlayDirectory(checkout) ?? checkout) : join(checkout, path);
  if (['gm.manifest.json', 'src/manifest.ts', 'src/game.ts'].some((path) => existsSync(join(gameDirectory, path)))) {
    const errors = checkDescription(gameDirectory);
    if (errors.length) throw new UsageError(errors.join('; '), 'shorten the game description');
  }
  // The publish rights check trusts this value, so it comes from GitHub or the operator, never a default.
  let repoVisibility = repoFlag;
  if (repoVisibility === undefined) {
    const answer = spawnSync('gh', ['api', `repos/${repo[1]}/${repo[2]}`, '--jq', '.visibility'], {
      env: { ...ctx.env, GH_PROMPT_DISABLED: '1' },
      encoding: 'utf8',
      timeout: 20_000,
    });
    const seen = answer.status === 0 ? answer.stdout.trim() : '';
    if (seen === 'public') repoVisibility = 'public';
    else if (seen === 'private' || seen === 'internal') repoVisibility = 'private';
    else
      throw new UsageError(
        `cannot read ${repo[1]}/${repo[2]}'s visibility from GitHub: ${`${answer.stderr ?? ''}${answer.error?.message ?? ''}`.trim().split('\n')[0] || seen || 'no answer'}`,
        'pass --repo-visibility public or private',
      );
  }
  const env = hostEnv(ctx, home);
  if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
  const api = (
    typeof flags.api === 'string' ? flags.api : env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : ''
  ).replace(/\/+$/, '');
  if (!api) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
  await beforeWrite?.();
  const response = await request(`${api}/internal/operator/games`, {
    method: 'POST',
    headers: { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({
      slug: args[0],
      title: flags.title,
      repo: { owner: repo[1], name: repo[2], path },
      daemon: { port, checkoutPath: checkout },
      ...(typeof flags.owner === 'string' ? { ownerId: flags.owner } : {}),
      ...(typeof flags.visibility === 'string' ? { visibility: flags.visibility } : {}),
      repoVisibility,
      ...(flags['create-only'] === true ? { createOnly: true } : {}),
      ...(flags['unreleased-named'] === true ? { unreleasedNamed: true } : {}),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status !== 200 && response.status !== 201)
    throw new RegistrationRejected(response.status, response.body);
  let game: unknown;
  try {
    game = JSON.parse(response.body);
  } catch {
    throw new CommandError('registration returned invalid JSON');
  }
  if (
    game === null ||
    typeof game !== 'object' ||
    Array.isArray(game) ||
    !('ownerId' in game) ||
    typeof game.ownerId !== 'string'
  )
    throw new CommandError('registration returned invalid JSON');
  if ('descriptionCheck' in game && game.descriptionCheck === 'unchecked')
    ctx.err('warning: API could not inspect the game manifest; publish validates the description');
  if ('repoAccess' in game && game.repoAccess === 'denied') ctx.err(repoUnreadable(`${repo[1]}/${repo[2]}`));
  if (ctx.json) printJson(ctx, game);
  else ctx.out(`registered ${args[0]} (owner: ${game.ownerId})`);
  return EXIT.ok;
}
