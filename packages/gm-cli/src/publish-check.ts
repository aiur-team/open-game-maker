import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { checkLocalBoundary, localGitEnvironment } from '@ogm/commit/local-boundary';
import { loadEnv } from '@ogm/config';
import { boundaryProfileTerms, gameFolder, githubCheckoutRepository } from '@ogm/contracts';

import { EXIT, UsageError, type GmContext } from './command.js';
import { printJson } from './context.js';
import { legacyPublishRightsIssue } from './legacy-publish-rights.js';
import { workspaceRoot } from './outbox.js';

class PolicyUnavailable extends Error {}

function readPolicyEnv(path: string): Record<string, string | undefined> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const values: Record<string, string> = {};
  const policyKeys = new Set(['OGM_DATA_DIR', 'OGM_BLOCKLIST_FILE', 'OGM_INSTANCE_REPO']);
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const assignment = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(trimmed);
    if (!assignment) continue; // systemd ignores non-assignment lines.
    const [, key, raw] = assignment;
    const value = raw!.trim();
    if (!policyKeys.has(key!)) {
      // An unfinished unrelated value can consume a following policy assignment in systemd.
      if (
        (value.startsWith("'") && !/^'[^']*'/u.test(value)) ||
        (value.startsWith('"') && !/^"(?:[^"\\]|\\.)*"/u.test(value)) ||
        /\\$/u.test(value)
      )
        throw new PolicyUnavailable('unsupported environment file syntax');
      continue;
    }
    if (value.startsWith("'")) {
      if (!/^'[^']*'$/u.test(value)) throw new PolicyUnavailable('unsupported environment file syntax');
      values[key!] = value.slice(1, -1);
    } else if (value.startsWith('"')) {
      if (!/^"[^"\\]*"$/u.test(value)) throw new PolicyUnavailable('unsupported environment file syntax');
      values[key!] = value.slice(1, -1);
    } else {
      if (/[\\'"]/u.test(value)) throw new PolicyUnavailable('unsupported environment file syntax');
      values[key!] = value;
    }
  }
  return values;
}

function localPolicy(
  ctx: GmContext,
  slug: string,
  checkout: string,
  verifiedVisibility: 'public' | 'private' | undefined,
  gitEnv: Record<string, string>,
): {
  gamePath: string;
  repository: string;
  visibility: 'public' | 'private';
  blocklistFile: string;
  profileNames: string[];
} {
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const api = readPolicyEnv(join(envDir, 'api.env'));
  const commit = readPolicyEnv(join(envDir, 'ogm-commit.env'));
  if (!commit.OGM_BLOCKLIST_FILE && !commit.OGM_DATA_DIR)
    throw new PolicyUnavailable('commit policy configuration unavailable');
  const data = loadEnv(
    'gm publish check',
    { OGM_DATA_DIR: { kind: 'path' } },
    {
      OGM_DATA_DIR: api.OGM_DATA_DIR || ctx.env?.OGM_DATA_DIR,
    },
  ).OGM_DATA_DIR;
  const commitEnv = loadEnv(
    'gm publish check',
    { OGM_DATA_DIR: { kind: 'path' }, OGM_BLOCKLIST_FILE: { kind: 'path', required: false } },
    {
      OGM_DATA_DIR: commit.OGM_DATA_DIR || data,
      OGM_BLOCKLIST_FILE: commit.OGM_BLOCKLIST_FILE,
    },
  );
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'), { readOnly: true });
  try {
    const games = db
      .prepare(
        'SELECT github_path, github_owner, github_repo, repo_visibility FROM games WHERE slug = ? OR github_path = ?',
      )
      .all(slug, gameFolder(slug));
    if (games.length !== 1) throw new PolicyUnavailable('game registration unavailable or ambiguous');
    const game = games[0]!;
    if (game.repo_visibility !== 'private' && game.repo_visibility !== 'public')
      throw new PolicyUnavailable('invalid visibility');
    if (game.github_path !== null && typeof game.github_path !== 'string')
      throw new PolicyUnavailable('invalid game path');
    if (game.repo_visibility === 'private' && !verifiedVisibility)
      throw new PolicyUnavailable('repository visibility unavailable');
    const [instanceOwner, instanceName] = (api.OGM_INSTANCE_REPO || ctx.env?.OGM_INSTANCE_REPO || '').split('/');
    const owner = game.github_owner ?? instanceOwner;
    const name = game.github_repo ?? instanceName;
    const origin = execFileSync('git', ['-C', checkout, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitEnv,
    });
    if (
      typeof owner !== 'string' ||
      typeof name !== 'string' ||
      !owner ||
      !name ||
      githubCheckoutRepository(origin) !== `${owner}/${name}`.toLowerCase()
    )
      throw new PolicyUnavailable('checkout repository does not match registration');
    const profiles = db
      .prepare(
        `SELECT u.name, u.email, a.added_by AS addedBy, q.email AS qaEmail
         FROM user u
         LEFT JOIN allowed_users a ON a.email = lower(trim(u.email))
         LEFT JOIN qa_users q ON q.email = lower(trim(u.email))
         ORDER BY u.name`,
      )
      .all();
    const validatedProfiles = profiles.map(({ name, email, addedBy, qaEmail }) => {
      if (
        typeof name !== 'string' ||
        typeof email !== 'string' ||
        (addedBy !== null && typeof addedBy !== 'string') ||
        (qaEmail !== null && typeof qaEmail !== 'string')
      )
        throw new PolicyUnavailable('invalid profile');
      return { name, email, addedBy, qaEmail };
    });
    return {
      gamePath: game.github_path ?? gameFolder(slug),
      repository: `${owner}/${name}`.toLowerCase(),
      visibility: game.repo_visibility === 'public' ? 'public' : verifiedVisibility!,
      blocklistFile: commitEnv.OGM_BLOCKLIST_FILE ?? join(commitEnv.OGM_DATA_DIR, 'blocklist.txt'),
      profileNames: boundaryProfileTerms(validatedProfiles),
    };
  } finally {
    db.close();
  }
}

export async function checkPublish(ctx: GmContext, slug: string, flags: Record<string, unknown>): Promise<number> {
  if (flags.api || flags.keep || flags['dry-run'])
    throw new UsageError('--check cannot be combined with --api, --keep or --dry-run', 'gm help publish');
  const visibility = flags['repo-visibility'];
  if (visibility !== undefined && visibility !== 'public' && visibility !== 'private')
    throw new UsageError('--repo-visibility must be public or private', 'gm help publish');
  try {
    const checkout = typeof flags.checkout === 'string' ? flags.checkout : workspaceRoot(ctx.cwd);
    const gitSettings = {
      path: ctx.env?.PATH,
      home: ctx.home ?? homedir(),
      configGlobal: ctx.env?.GIT_CONFIG_GLOBAL,
      configSystem: ctx.env?.GIT_CONFIG_SYSTEM,
    };
    const policy = localPolicy(ctx, slug, checkout, visibility, localGitEnvironment(gitSettings));
    const { verdict, blocklistUnavailable } = await checkLocalBoundary({
      ...policy,
      checkout,
      gitSettings,
      assetsRoot: ctx.assetsRoot,
      ref: typeof flags.sha === 'string' ? flags.sha : 'HEAD',
    });
    if (blocklistUnavailable) {
      ctx.err('blocklist unavailable');
      return EXIT.host;
    }
    const legacyIssue = legacyPublishRightsIssue(policy.repository, slug, policy.gamePath, verdict);
    if (ctx.json) printJson(ctx, verdict);
    else if (verdict.allowed) ctx.out('release gate passed');
    else for (const { path, detail } of verdict.reasons) ctx.err(path ? `${path}: ${detail}` : detail);
    if (legacyIssue)
      ctx.err(`${slug}: legacy rights allowlist applies to checks only; publishing remains blocked: ${legacyIssue}`);
    return verdict.allowed || legacyIssue ? EXIT.ok : EXIT.failed;
  } catch (error) {
    const reason =
      error instanceof PolicyUnavailable ? error.message : error instanceof Error ? error.name : 'UnknownError';
    ctx.err(`release gate unavailable: ${reason}`);
    return EXIT.host;
  }
}
