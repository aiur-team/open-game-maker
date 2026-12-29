import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  githubCheckoutRepository,
  RepositoryAccessSchema,
  RepositoryRebindPlanSchema,
  RepositoryRebindResultSchema,
  type RepositoryAccess,
  type RepositoryRebindPlan,
  type RepositoryRebindResult,
} from '@ogm/contracts';
import { parse } from 'yaml';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { hostEnv, request } from '../publish/index.js';
import { repoUnreadable } from './register.js';

const GAME_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function readPlan(file: string, slug: string): RepositoryRebindResult {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const preview = RepositoryRebindResultSchema.parse(data);
    if (preview.applied || preview.slug !== slug) throw new Error('Preview does not match this game');
    return preview;
  } catch {
    throw new UsageError('invalid rebind preview file', 'save the output of gm games rebind with --json');
  }
}

function checkoutPort(checkoutPath: string, repository: string): number {
  try {
    const remote = execFileSync('git', ['-C', checkoutPath, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const config = parse(readFileSync(join(checkoutPath, '.aiur', 'config'), 'utf8')) as {
      server?: { port?: unknown };
    } | null;
    if (githubCheckoutRepository(remote) !== repository.toLowerCase()) throw new Error('Origin differs');
    const port = config?.server?.port;
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535)
      throw new Error('Invalid daemon port');
    return port;
  } catch {
    throw new UsageError(
      'the target checkout must have the matching GitHub origin and a valid Aiur port',
      'check the checkout origin and .aiur/config server.port',
    );
  }
}

function repoVisibility(repository: string, env?: NodeJS.ProcessEnv): 'public' | 'private' {
  let checked: string;
  try {
    checked = execFileSync('gh', ['api', `repos/${repository}`, '--jq', '.visibility'], {
      env: { ...env, GH_PROMPT_DISABLED: '1' },
      encoding: 'utf8',
      timeout: 20_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new UsageError(
      'cannot verify the target repository visibility with GitHub',
      'verify that gh can access the target repository',
    );
  }
  if (checked === 'public') return checked;
  if (checked === 'private' || checked === 'internal') return 'private';
  throw new UsageError('unknown target repository visibility', 'check the repository settings in GitHub');
}

/** One line for each access that is missing on the target repository or that could not be checked. */
function accessNotes(access: RepositoryAccess, repository: string, state: 'missing' | 'unknown'): string[] {
  const notes = {
    issues: {
      missing: repoUnreadable(repository),
      unknown: `warning: could not check whether the API's GitHub identity can read the issues of ${repository}`,
    },
    botWrite: {
      missing: `warning: the bot account has no write access to ${repository}; invite the account in OGM_BUILDER_BOT_LOGIN with write access and accept the invitation, or its branches and pull requests will fail`,
      unknown: `warning: could not check whether the bot account has write access to ${repository}`,
    },
    app: {
      missing: `warning: the GitHub App is not installed on ${repository}; add the repository to the App's installation, or commits and releases will fail`,
      unknown: `warning: could not check whether the GitHub App is installed on ${repository}`,
    },
  };
  return (['issues', 'botWrite', 'app'] as const)
    .filter((key) => access[key] === state)
    .map((key) => notes[key][state]);
}

/** The API's refusal to move a game to a repository that the platform cannot work in, or undefined. */
function accessRefusal(data: unknown, repository: string): CommandError | undefined {
  const { error, details } = (data ?? {}) as { error?: unknown; details?: { access?: unknown } };
  const access = RepositoryAccessSchema.safeParse(details?.access);
  if (error !== 'rebind_access_missing' || !access.success) return undefined;
  const missing = accessNotes(access.data, repository, 'missing').join('\n');
  return new CommandError(
    `the game was not moved, because access is missing:\n${missing}\ngive the access and apply again, or pass --allow-missing-access`,
  );
}

async function operatorJson(
  url: string,
  headers: Record<string, string>,
  body?: RepositoryRebindPlan & Record<string, unknown>,
) {
  const result = await request(url, {
    method: body ? 'POST' : 'GET',
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  try {
    const data: unknown = JSON.parse(result.body);
    if (result.status === 200) return data;
    const refusal = body && accessRefusal(data, `${body.target.repo.owner}/${body.target.repo.name}`);
    if (refusal) throw refusal;
    const code =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error : undefined;
    throw new CommandError(`game repository rebind failed (HTTP ${result.status}${code ? `, ${code}` : ''})`);
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new CommandError(`invalid operator response (HTTP ${result.status})`);
  }
}

export const command: GmCommand = {
  name: 'games rebind',
  summary: 'preview or apply a move of an existing game to another repository',
  usage:
    '<slug> [--repo <owner/repo> --folder <games/slug|.> --checkout <path>] [--apply --plan <preview.json> [--allow-missing-access]] [--api <url>]',
  flags: {
    repo: { type: 'string', help: 'target repository owner/name' },
    folder: { type: 'string', help: 'target game folder, or . for a root game' },
    checkout: { type: 'string', help: 'target repository checkout' },
    plan: { type: 'string', help: 'saved JSON preview generated by this command' },
    apply: { type: 'boolean', help: 'apply the saved preview after rechecking the current binding' },
    'allow-missing-access': {
      type: 'boolean',
      help: 'apply even though the preview names access that is missing on the target repository',
    },
    api: { type: 'string', help: 'operator API base URL' },
  },
  async run(ctx, args, flags) {
    const slug = args[0];
    if (args.length !== 1 || !slug || slug.length > 48 || !GAME_SLUG.test(slug))
      throw new UsageError('an existing game slug is required', 'gm help games rebind');
    const applying = flags.apply === true;
    const env = hostEnv(ctx, ctx.home ?? homedir());
    if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
    const api = (
      typeof flags.api === 'string' ? flags.api : env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : ''
    ).replace(/\/+$/, '');
    if (!api) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
    const url = `${api}/internal/operator/games/${encodeURIComponent(slug)}`;
    const headers = { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN, 'content-type': 'application/json' };

    let plan: RepositoryRebindPlan;
    let expectedTarget: Pick<RepositoryRebindResult, 'daemonKey' | 'daemon'> | undefined;
    if (applying) {
      if (typeof flags.plan !== 'string' || flags.repo || flags.folder || flags.checkout)
        throw new UsageError('apply requires the saved preview', 'pass --plan <preview.json> --apply');
      const preview = readPlan(resolve(ctx.cwd, flags.plan), slug);
      plan = preview.plan;
      expectedTarget = { daemonKey: preview.daemonKey, daemon: preview.daemon };
      const repository = `${plan.target.repo.owner}/${plan.target.repo.name}`;
      if (
        checkoutPort(plan.target.daemon.checkoutPath, repository) !== plan.target.daemon.port ||
        repoVisibility(repository, ctx.env) !== plan.target.repoVisibility
      )
        throw new UsageError('the target checkout or repository changed since preview', 'create a fresh preview');
    } else {
      const repo = typeof flags.repo === 'string' && /^([a-z0-9-]+)\/([a-z0-9._-]+)$/iu.exec(flags.repo);
      const folder = flags.folder === '.' ? '' : flags.folder;
      if (flags.plan || !repo || (folder !== '' && folder !== `games/${slug}`) || typeof flags.checkout !== 'string')
        throw new UsageError('target repository, folder and checkout are required', 'gm help games rebind');
      const checkoutPath = resolve(ctx.cwd, flags.checkout);
      const repository = `${repo[1]}/${repo[2]}`;
      const port = checkoutPort(checkoutPath, repository);
      const visibility = repoVisibility(repository, ctx.env);
      const facts = (await operatorJson(url, headers)) as {
        game?: { id?: unknown; repo?: unknown; repoVisibility?: unknown };
        daemon?: { port?: unknown; checkoutPath?: unknown; unit?: unknown; envFile?: unknown };
      } | null;
      const daemon = facts?.daemon;
      const parsed = RepositoryRebindPlanSchema.safeParse({
        gameId: facts?.game?.id,
        expected: {
          repo: facts?.game?.repo,
          repoVisibility: facts?.game?.repoVisibility,
          daemon: daemon && {
            checkoutPath: daemon.checkoutPath,
            port: daemon.port,
            unit: daemon.unit,
            envFile: daemon.envFile,
          },
        },
        target: {
          repo: { owner: repo[1], name: repo[2], path: folder },
          repoVisibility: visibility,
          daemon: { checkoutPath, port },
        },
      });
      if (!parsed.success) throw new CommandError('the existing game repository or daemon is not registered');
      plan = parsed.data;
    }
    const result = RepositoryRebindResultSchema.safeParse(
      await operatorJson(`${url}/rebind`, headers, {
        ...plan,
        apply: applying,
        expectedTarget,
        ...(applying && flags['allow-missing-access'] === true ? { allowMissingAccess: true } : {}),
      }),
    );
    if (!result.success || result.data.slug !== slug || result.data.applied !== applying)
      throw new CommandError('invalid repository rebind receipt');
    const { repo } = result.data.plan.target;
    for (const state of ['missing', 'unknown'] as const)
      for (const note of accessNotes(result.data.access, `${repo.owner}/${repo.name}`, state)) ctx.err(note);
    if (ctx.json) printJson(ctx, result.data);
    else {
      const { expected, target } = result.data.plan;
      const binding = ({ repo, daemon, repoVisibility }: RepositoryRebindPlan['target']) =>
        `${repo.owner}/${repo.name} ${repo.path || '.'} (${repoVisibility}, ${daemon.checkoutPath}, port ${daemon.port})`;
      ctx.out(`Game ${result.data.plan.gameId} (${result.data.slug})`);
      ctx.out(`From ${binding(expected)}`);
      ctx.out(`Source unit ${expected.daemon.unit}`);
      ctx.out(`To ${binding(target)}`);
      ctx.out(`Target daemon ${result.data.daemonKey} (${result.data.daemon.unit})`);
      ctx.out(
        result.data.applied ? 'Repository binding updated.' : 'Preview complete. Save the --json preview for --apply.',
      );
    }
    return EXIT.ok;
  },
};
