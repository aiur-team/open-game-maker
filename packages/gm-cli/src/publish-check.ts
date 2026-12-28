import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { HostGrantError, hostFileGrants, standaloneBlobGrants } from '@ogm/asset-cards/host-grants';
import { checkLocalBoundary, localGitEnvironment, sensitiveLocalDiagnostic } from '@ogm/commit/local-boundary';
import { loadEnv } from '@ogm/config';
import { boundaryProfileTerms, gameFolder, githubCheckoutRepository, type BoundaryVerdict } from '@ogm/contracts';
import { corePinDirectory } from '@ogm/game-repo-template/core-pin-record';
import { pinDirectory } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';

import { EXIT, UsageError, type GmContext } from './command.js';
import { commitEnvFile, missingBlocklist, missingPolicy } from './commit-env.js';
import { printJson } from './context.js';
import { workspaceRoot } from './outbox.js';
import { checkCommittedSource, PublishHostUnavailable } from './publish-committed-source.js';
import { refuseSharedLinks } from './shared-links.js';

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
  const policyKeys = new Set([
    'OGM_DATA_DIR',
    'OGM_BLOCKLIST_FILE',
    'OGM_INSTANCE_REPO',
    'OGM_INSTANCE_AUDIENCE',
    'OGM_ASSETS_ROOT',
    'OGM_BLOB_ROOT',
  ]);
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

function profileTerms(db: DatabaseSync): string[] {
  const profiles = db
    .prepare(
      `SELECT u.name, u.email, a.added_by AS addedBy, q.email AS qaEmail
     FROM user u
     LEFT JOIN allowed_users a ON a.email = lower(trim(u.email))
     LEFT JOIN qa_users q ON q.email = lower(trim(u.email))
     ORDER BY u.name`,
    )
    .all();
  return boundaryProfileTerms(
    profiles.map(({ name, email, addedBy, qaEmail }) => {
      if (
        typeof name !== 'string' ||
        typeof email !== 'string' ||
        (addedBy !== null && typeof addedBy !== 'string') ||
        (qaEmail !== null && typeof qaEmail !== 'string')
      )
        throw new PolicyUnavailable('invalid profile');
      return { name, email, addedBy, qaEmail };
    }),
  );
}

type LocalPolicy = {
  gamePath: string;
  standaloneGame: Parameters<typeof standaloneBlobGrants>[1] | null;
  repository: string;
  visibility: 'public' | 'private';
  listed: boolean;
  instanceAudience: 'public' | 'private';
  commitAssetsRoot: string | null;
  publishAssetsRoot: string | null;
  publishBlobRoot: string | null;
  blocklistFile: string;
  commitFile: string;
  profileNames: string[];
};

function localPolicy(
  ctx: GmContext,
  slug: string,
  checkout: string,
  verifiedVisibility: 'public' | 'private' | undefined,
  gitEnv: Record<string, string>,
): LocalPolicy {
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const api = readPolicyEnv(join(envDir, 'api.env'));
  const serviceApi = { ...api, ...readPolicyEnv(join(envDir, 'asset-watch.env')) };
  const commitFile = commitEnvFile(envDir);
  const commit = readPolicyEnv(commitFile);
  if (!commit.OGM_BLOCKLIST_FILE && !commit.OGM_DATA_DIR) throw new PolicyUnavailable(missingPolicy(commitFile));
  const data = loadEnv(
    'gm publish check',
    { OGM_DATA_DIR: { kind: 'path' } },
    {
      OGM_DATA_DIR: serviceApi.OGM_DATA_DIR || ctx.env?.OGM_DATA_DIR,
    },
  ).OGM_DATA_DIR;
  const commitEnv = loadEnv(
    'gm publish check',
    {
      OGM_DATA_DIR: { kind: 'path' },
      OGM_BLOCKLIST_FILE: { kind: 'path', required: false },
      OGM_ASSETS_ROOT: { kind: 'path', required: false },
    },
    {
      OGM_DATA_DIR: commit.OGM_DATA_DIR || data,
      OGM_BLOCKLIST_FILE: commit.OGM_BLOCKLIST_FILE,
      OGM_ASSETS_ROOT: commit.OGM_ASSETS_ROOT,
    },
  );
  const publishEnv = loadEnv(
    'gm publish check',
    { OGM_ASSETS_ROOT: { kind: 'path', required: false }, OGM_BLOB_ROOT: { kind: 'path', required: false } },
    api,
  );
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'), { readOnly: true });
  try {
    const games = db
      .prepare(
        'SELECT id, slug, github_path, github_owner, github_repo, repo_visibility, visibility FROM games WHERE slug = ? OR github_path = ?',
      )
      .all(slug, gameFolder(slug));
    if (games.length !== 1) throw new PolicyUnavailable('game registration unavailable or ambiguous');
    const game = games[0]!;
    if (game.repo_visibility !== 'private' && game.repo_visibility !== 'public')
      throw new PolicyUnavailable('invalid visibility');
    if (game.visibility !== 'private' && game.visibility !== 'listed')
      throw new PolicyUnavailable('invalid game visibility');
    const instanceAudience = serviceApi.OGM_INSTANCE_AUDIENCE || 'public';
    if (instanceAudience !== 'public' && instanceAudience !== 'private')
      throw new PolicyUnavailable('invalid instance audience');
    if (game.github_path !== null && typeof game.github_path !== 'string')
      throw new PolicyUnavailable('invalid game path');
    const gamePath = game.github_path ?? gameFolder(slug);
    if (
      typeof game.id !== 'string' ||
      (game.slug !== null && typeof game.slug !== 'string') ||
      (!gamePath && !game.slug)
    )
      throw new PolicyUnavailable('invalid game identity');
    if (game.repo_visibility === 'private' && !verifiedVisibility)
      throw new PolicyUnavailable('repository visibility unavailable');
    const [instanceOwner, instanceName] = (serviceApi.OGM_INSTANCE_REPO || ctx.env?.OGM_INSTANCE_REPO || '').split('/');
    const owner = game.github_owner ?? (gamePath ? instanceOwner : null);
    const name = game.github_repo ?? (gamePath ? instanceName : null);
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
    return {
      gamePath,
      standaloneGame: !gamePath && game.slug ? { gameId: game.id, slug: game.slug, repo: { owner, name } } : null,
      repository: `${owner}/${name}`.toLowerCase(),
      visibility: game.repo_visibility === 'public' ? 'public' : verifiedVisibility!,
      listed: game.visibility === 'listed',
      instanceAudience,
      commitAssetsRoot: commitEnv.OGM_ASSETS_ROOT ?? null,
      publishAssetsRoot: ctx.env?.OGM_ASSETS_ROOT ? ctx.assetsRoot : (publishEnv.OGM_ASSETS_ROOT ?? ctx.assetsRoot),
      publishBlobRoot: ctx.env?.OGM_BLOB_ROOT ? ctx.blobRoot : (publishEnv.OGM_BLOB_ROOT ?? ctx.blobRoot),
      blocklistFile: commitEnv.OGM_BLOCKLIST_FILE ?? join(commitEnv.OGM_DATA_DIR, 'blocklist.txt'),
      commitFile,
      profileNames: profileTerms(db),
    };
  } finally {
    db.close();
  }
}

/** Read again for every check, so a revoked grant counts at once (#3660). */
function policyFileGrants(home: string, { standaloneGame, listed, instanceAudience, visibility }: LocalPolicy) {
  return standaloneGame
    ? hostFileGrants(home, { ...standaloneGame, listed, instanceAudience, repoVisibility: visibility })
    : undefined;
}

/** Refuses a checkout that holds a local build of a shared package before it looks at what is committed. */
export async function checkPublish(ctx: GmContext, slug: string, flags: Record<string, unknown>): Promise<number> {
  refuseSharedLinks(typeof flags.checkout === 'string' ? flags.checkout : ctx.cwd);
  return checkCommitted(ctx, slug, flags);
}

async function checkCommitted(ctx: GmContext, slug: string, flags: Record<string, unknown>): Promise<number> {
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
    const gitEnv = localGitEnvironment(gitSettings);
    const policy = localPolicy(ctx, slug, checkout, visibility, gitEnv);
    const fileGrants = policyFileGrants(gitSettings.home, policy);
    const ref = typeof flags.sha === 'string' ? flags.sha : 'HEAD';
    const commit = execFileSync(
      'git',
      ['-C', checkout, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: gitEnv,
      },
    ).trim();
    const { verdict, blocklistUnavailable, libraryUnavailable } = await checkLocalBoundary({
      ...policy,
      checkout,
      gitSettings,
      assetsRoot: policy.commitAssetsRoot,
      corePins: corePinDirectory(gitSettings.home),
      instancePins: pinDirectory(INSTANCE_PIN, gitSettings.home),
      privateInstance: policy.listed && policy.instanceAudience === 'private',
      fileGrants,
      ref: commit,
    });
    if (blocklistUnavailable) {
      ctx.err(missingBlocklist(policy.blocklistFile, policy.commitFile));
      return EXIT.host;
    }
    if (libraryUnavailable) {
      ctx.err('host asset library verification is unavailable');
      return EXIT.host;
    }
    const refusal = await checkCommittedSource({
      checkout,
      commit,
      gamePath: policy.gamePath,
      env: gitEnv,
      listed: policy.listed,
      instanceAudience: policy.instanceAudience,
      visibility: policy.visibility,
      assetsRoot: policy.publishAssetsRoot,
      blobRoot: policy.publishBlobRoot,
      standaloneGrants: policy.standaloneGame
        ? await standaloneBlobGrants(ctx.home ?? homedir(), policy.standaloneGame)
        : undefined,
      fileGrants,
    });
    const privateFinding =
      verdict.reasons.some(({ code }) => code === 'secret' || code === 'pii') ||
      (refusal && sensitiveLocalDiagnostic(refusal.detail, policy.profileNames));
    const hostedReasons = verdict.reasons.map((reason) => ({
      ...reason,
      ...(reason.path && sensitiveLocalDiagnostic(reason.path, policy.profileNames)
        ? { path: '[sensitive path withheld]' }
        : {}),
      ...(sensitiveLocalDiagnostic(reason.detail, policy.profileNames) ? { detail: 'sensitive details withheld' } : {}),
    }));
    const reasons: BoundaryVerdict['reasons'] = refusal
      ? [
          ...hostedReasons,
          {
            code: refusal.code,
            detail: privateFinding
              ? refusal.name === 'package' && refusal.detail.includes(' has no package.json in ')
                ? 'package.json missing; sensitive details withheld'
                : `${refusal.name}: sensitive details withheld`
              : refusal.detail,
          },
        ]
      : hostedReasons;
    const result = { allowed: verdict.allowed && !refusal, reasons };
    if (ctx.json) printJson(ctx, result);
    else if (result.allowed) ctx.out('release gate passed');
    else for (const { path, detail } of result.reasons) ctx.err(path ? `${path}: ${detail}` : detail);
    return result.allowed ? EXIT.ok : EXIT.failed;
  } catch (error) {
    const reason =
      error instanceof PolicyUnavailable || error instanceof PublishHostUnavailable || error instanceof HostGrantError
        ? error.message
        : error instanceof Error
          ? error.name
          : 'UnknownError';
    ctx.err(`release gate unavailable: ${reason}`);
    return EXIT.host;
  }
}
