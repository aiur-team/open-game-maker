import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { CommandError, EXIT, UsageError, type FlagSpec, type GmContext } from './command.js';
import { readEnvFile } from './commands/publish/index.js';
import { githubCredentialHelper } from './external-import/checkout.js';
import { isEmptyDirectory } from './filesystem.js';
import { splitGit } from './game-split/git.js';
import * as github from './instance-github.js';
import { writeInstance } from './instance-template.js';

export const SETUP_FLAGS: FlagSpec = {
  app: { type: 'string', help: "the app's address (default OGM_APP_ORIGIN)" },
  name: { type: 'string', help: "the repository's name (default from the app's address)" },
  org: { type: 'string', help: 'GitHub organization to make it in (default the account signed in to gh)' },
  dir: { type: 'string', help: 'the local copy (default ~/games/<name>)' },
};

const NAME = 'OGM_INSTANCE_REPO';
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null'];
const BOT = [
  ...['-c', 'user.name=open-game-maker[bot]'],
  ...['-c', 'user.email=open-game-maker[bot]@users.noreply.github.com'],
];

type Plan = {
  /** What the first commit and the repository's description say: nothing without it is taken for this instance's. */
  marker: string;
  name: string;
  /** Unknown until the account is, unless a flag or api.env names it. */
  owner?: string;
  directory: string;
  envFile: string;
  /** api.env names the repository already. */
  recorded: boolean;
  /** api.env or the environment does. */
  configured: boolean;
  /** The flags of this call, for the command the person runs next. */
  again: string;
};

function plan(ctx: GmContext, flags: Record<string, unknown>): Plan {
  const flag = (name: string) => (typeof flags[name] === 'string' ? (flags[name] as string) : undefined);
  const home = ctx.home ?? homedir();
  const envFile = join(ctx.env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env'), 'api.env');
  const file = readEnvFile(envFile);
  const app = flag('app') ?? (ctx.env?.OGM_APP_ORIGIN || file.OGM_APP_ORIGIN || '');
  const host = URL.canParse(app) ? new URL(app).hostname : '';
  if (!host)
    throw new UsageError('no address of the app to name the repository after', 'pass --app https://<app-host>');
  const name = flag('name') ?? host.replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '');
  if (!/^(?!\.{1,2}$)[\w.-]{1,100}$/u.test(name))
    throw new UsageError(`not a repository name: ${name}`, 'use letters, digits, ".", "-" and "_"');
  const org = flag('org');
  if (org !== undefined && !/^[a-z0-9][a-z0-9-]*$/iu.test(org))
    throw new UsageError(`not a GitHub organization: ${org}`, 'pass its name as in github.com/<name>');

  const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
  const configured = [file[NAME], ctx.env?.[NAME]].filter((value) => value !== undefined && value !== '');
  const owner = org ?? configured[0]?.split('/')[0];
  const other = configured.find((value) => !same(value, `${owner}/${name}`));
  if (other)
    throw new UsageError(
      `${NAME} already names ${other}, not ${org ? `${org}/` : ''}${name}; nothing was changed`,
      `keep that repository, or empty ${NAME} in ${envFile} to make a new one`,
    );
  const given = ['app', 'name', 'org', 'dir'].filter((key) => flag(key) !== undefined);
  return {
    marker: `Open Game Maker instance ${host}`,
    name,
    owner,
    directory: resolve(ctx.cwd, flag('dir') ?? join(home, 'games', name)),
    envFile,
    recorded: Boolean(file[NAME]),
    configured: configured.length > 0,
    again: given.map((key) => ` --${key} ${flag(key)}`).join(''),
  };
}

/** The first commit of this instance's local copy; null when there is none yet, 'other' when something else is there. */
function localCopy(ctx: GmContext, { directory, marker }: Plan): string | null {
  if (!existsSync(directory) || isEmptyDirectory(directory)) return null;
  const git = splitGit(directory, ctx.env ?? {});
  if (!existsSync(join(directory, '.git')) || !git.ok(['rev-parse', '--verify', 'refs/heads/main'])) return 'other';
  const first = git.text(['rev-list', '--max-parents=0', 'refs/heads/main']).split('\n').at(-1)!;
  return git.text(['log', '-1', '--format=%s', first]) === marker ? first : 'other';
}

const notOurs = ({ directory }: Plan) =>
  new UsageError(`${directory} holds something else than this instance's repository`, 'pass --dir <empty directory>');

function makeLocal(ctx: GmContext, { directory, marker }: Plan): void {
  writeInstance(directory, (staging) => {
    const git = splitGit(staging, ctx.env ?? {});
    git.bytes(['init', '--quiet', '--initial-branch=main']);
    git.bytes(['add', '--all', '--force']);
    git.bytes([...BOT, ...NO_HOOKS, 'commit', '--quiet', '--no-gpg-sign', '-m', marker]);
  });
}

function upload(ctx: GmContext, { directory }: Plan, repository: string): void {
  const git = splitGit(directory, ctx.env ?? {});
  const url = `https://github.com/${repository}.git`;
  if (!git.ok(['config', '--get', 'remote.origin.url'])) git.bytes(['remote', 'add', 'origin', url]);
  try {
    git.bytes([...NO_HOOKS, ...githubCredentialHelper, 'push', '--quiet', url, 'refs/heads/main:refs/heads/main']);
  } catch (error) {
    const { message } = error as Error;
    const state = `${repository} is made, but still empty`;
    if (/\bworkflows?\b.*\b(?:scope|permission)/u.test(message))
      throw new UsageError(`${state}: the GitHub sign-in of gh lacks the permission workflow`, github.SCOPES_FIX);
    throw new CommandError(`${state}; run this again to upload its files. ${message}`);
  }
}

/** Names the repository where every other command and the API read it. */
function record({ envFile }: Plan, repository: string): void {
  const path = realpathSync(envFile);
  const rest = readFileSync(path, 'utf8').replace(new RegExp(`^${NAME}=.*\\n?`, 'gmu'), '');
  const next = `${path}.${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(next, `${rest.trimEnd()}\n${NAME}=${repository}\n`.trimStart(), { mode: 0o600, flag: 'wx' });
    renameSync(next, path);
  } finally {
    rmSync(next, { force: true });
  }
}

/** Whether the repository on GitHub is complete. Throws when it is not this instance's. */
function completeOnGitHub(ctx: GmContext, target: Plan, repository: string, remote: github.InstanceRemote): boolean {
  const { marker, configured, directory } = target;
  const complete = github.hasMain(ctx, repository);
  /* GitHub answers an old name with the repository that moved away from it. */
  const named = remote.full_name.toLowerCase() === repository.toLowerCase();
  if (!named || !(remote.description === marker || (configured && complete)))
    throw new UsageError(
      `the name ${repository} is taken by a repository that was not made for this instance`,
      'pass --name <another name>',
    );
  if (!remote.private)
    throw new UsageError(`${repository} is public`, 'make it private in its settings on GitHub, then run this again');
  const local = complete ? localCopy(ctx, target) : null;
  if (local && local !== 'other' && !github.hasCommit(ctx, repository, local))
    throw new UsageError(
      `${repository} already has other content than ${directory}`,
      'pass --name <another name> to upload that folder, or move it away to keep what is on GitHub',
    );
  return complete;
}

function withoutAccount(ctx: GmContext, target: Plan, reason: string): number {
  const made = localCopy(ctx, target);
  if (made === 'other') throw notOurs(target);
  if (!made) makeLocal(ctx, target);
  ctx.out(
    made
      ? `already made in ${target.directory}; nothing changed`
      : `made this instance's repository in ${target.directory}`,
  );
  ctx.out(`It is on this computer only: ${reason}. To upload it: gh auth login, then`);
  ctx.out(`gm instance connect${target.again}`);
  return EXIT.ok;
}

/**
 * `gm instance setup` and `connect` (#4709). Each step first looks at what is there, so a run after a stop goes on with
 * the same repository. What can be refused is asked before GitHub is changed.
 */
export function setUpInstance(ctx: GmContext, flags: Record<string, unknown>, connect = false): number {
  const target = plan(ctx, flags);
  const account = github.githubAccount(ctx);
  if (typeof account === 'string') {
    if (connect || target.configured) throw new UsageError(account, 'gh auth login, then run this again');
    return withoutAccount(ctx, target, account);
  }
  const local = localCopy(ctx, target);
  if (connect && !local)
    throw new UsageError(`nothing to upload in ${target.directory}`, `gm instance setup${target.again}`);
  if (connect && local === 'other') throw notOurs(target);
  if (!target.recorded && !existsSync(target.envFile))
    throw new UsageError(`no ${target.envFile}`, 'pnpm --filter @ogm/config exec ogm-env-init api');

  const repository = `${target.owner ?? account.login}/${target.name}`;
  const remote = github.remoteRepository(ctx, repository);
  const complete = remote !== undefined && completeOnGitHub(ctx, target, repository, remote);
  if (complete && target.recorded) {
    ctx.out(`${repository} is already set up; nothing changed`);
    return EXIT.ok;
  }
  if (!complete) {
    if (local === 'other') throw notOurs(target);
    github.checkScopes(account.scopes);
    if (!remote) github.createRemote(ctx, account.login, repository, target.marker);
    if (!local) makeLocal(ctx, target);
    upload(ctx, target, repository);
    ctx.out(`https://github.com/${repository} is this instance's private repository; local copy: ${target.directory}`);
  }
  if (!target.recorded) {
    record(target, repository);
    ctx.out(`wrote ${NAME}=${repository} to ${target.envFile}`);
  }
  return EXIT.ok;
}
