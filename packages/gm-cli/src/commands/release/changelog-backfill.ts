import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { planChangelogBackfill } from '../../release-changelog-backfill.js';
import { readRepoMove } from '@ogm/game-repo-template/release-commit-map';
import { readEnvFile } from '../publish/index.js';

const Candidate = z.object({
  id: z.string(),
  sha: z.string().regex(/^[a-f0-9]{40}$/u),
  kind: z.enum(['publish', 'rollback']),
  sourceSha: z
    .string()
    .regex(/^[a-f0-9]{40}$/u)
    .nullable(),
  tag: z.string(),
  backfilled: z.boolean(),
});

export const command: GmCommand = {
  name: 'release changelog-backfill',
  summary: 'prepare missing recent release notes from merged game PRs',
  usage: '<slug> [--checkout <dir>] [--api <url>] [--limit <n>] [--apply]',
  example: 'gm release changelog-backfill cellar --checkout /path/to/repository',
  flags: {
    checkout: { type: 'string', help: 'repository checkout with the released commits' },
    api: { type: 'string', help: 'loopback API origin' },
    limit: { type: 'number', help: 'most recent releases to inspect (default 50)' },
    apply: { type: 'boolean', default: false, help: 'save missing notes after preparing them' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1 || !args[0])
      throw new UsageError('a game slug is required', 'gm help release changelog-backfill');
    const limit = typeof flags.limit === 'number' ? flags.limit : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new UsageError('limit must be from 1 to 50', 'gm help release changelog-backfill');
    const env = readEnvFile(join(ctx.env?.OGM_ENV_DIR || join(ctx.home!, '.config', 'ogm', 'env'), 'api.env'));
    const token = ctx.env?.OGM_INTERNAL_TOKEN || env.OGM_INTERNAL_TOKEN;
    const address =
      (flags.api as string | undefined) ?? (env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : '');
    let api: URL;
    try {
      api = new URL(address);
    } catch {
      throw new UsageError('a loopback API origin is required', 'gm help release changelog-backfill');
    }
    if (
      !token ||
      api.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname) ||
      api.username ||
      api.password ||
      api.pathname !== '/' ||
      api.search ||
      api.hash
    )
      throw new UsageError(
        'API operator configuration or loopback origin is invalid',
        'gm help release changelog-backfill',
      );
    const headers = { 'x-ogm-internal': token };
    const url = `${api.origin}/internal/operator/games/${encodeURIComponent(args[0])}`;
    const facts = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    if (!facts.ok) throw new CommandError(`Game lookup returned HTTP ${facts.status}.`);
    const data = (await facts.json()) as {
      game?: {
        id?: string;
        repoVisibility?: string;
        repo?: { path?: string | null; owner?: string | null; name?: string | null };
      };
      daemon?: { checkoutPath?: string | null } | null;
    };
    const repoPath = data.game?.repo?.path;
    const checkout = typeof flags.checkout === 'string' ? resolve(ctx.cwd, flags.checkout) : data.daemon?.checkoutPath;
    if (repoPath == null || !checkout)
      throw new CommandError('A registered game path and repository checkout are required.');
    const { id, repo } = data.game!;
    const move =
      id && repo?.owner && repo.name ? readRepoMove(ctx.home!, id, { owner: repo.owner, name: repo.name }) : null;
    const history = await fetch(`${url}/release-changelog-backfill`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!history.ok) throw new CommandError(`Release lookup returned HTTP ${history.status}.`);
    const parsed = z.object({ releases: z.array(Candidate).max(51) }).safeParse(await history.json());
    if (!parsed.success) throw new CommandError('Release lookup returned invalid data.');
    const git = (args: string[]) => {
      const result = spawnSync('git', ['-C', checkout, ...args], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        timeout: 30_000,
        env: { ...ctx.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false' },
      });
      return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
    };
    const entries = planChangelogBackfill({
      releases: parsed.data.releases,
      git,
      repoPath,
      limit,
      publicRepo: data.game?.repoVisibility === 'public',
      move,
    });
    if (flags.apply && entries.length) {
      const body = JSON.stringify({ entries });
      if (Buffer.byteLength(body) > 262144)
        throw new CommandError('Backfill is too large; retry with a smaller --limit.');
      const result = await fetch(`${url}/release-changelog-backfill`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      if (!result.ok) throw new CommandError(`Backfill returned HTTP ${result.status}.`);
      const answer = (await result.json()) as { updated?: unknown };
      if (answer.updated !== entries.length)
        throw new CommandError('Some releases already changed; review the backfill again.');
    }
    ctx.out(JSON.stringify({ dryRun: flags.apply !== true, entries }));
    return EXIT.ok;
  },
};
