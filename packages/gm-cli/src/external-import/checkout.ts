import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { CommandError } from '../command.js';
import { expandIgnoredInputs } from './ignored-inputs.js';

export type Environment = Record<string, string | undefined>;

// Build commands receive ordinary tool locations only. They do not inherit API or GitHub tokens.
function childEnvironment(env: Environment): Environment {
  const child: Environment = { GIT_TERMINAL_PROMPT: '0', CI: '1' };
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CACHE_HOME', 'PNPM_HOME', 'COREPACK_HOME']) {
    if (env[name] !== undefined) child[name] = env[name];
  }
  return child;
}

// Only trusted Git transport processes need GitHub credentials; recipe steps never receive them.
export function gitTransportEnvironment(env: Environment): Environment {
  const child = childEnvironment(env);
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_CONFIG_DIR', 'XDG_CONFIG_HOME']) {
    if (env[name] !== undefined) child[name] = env[name];
  }
  return child;
}

export function isolatedGitEnvironment(env: Environment): Environment {
  return {
    ...childEnvironment(env),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_LFS_SKIP_SMUDGE: '1',
  };
}

export const githubCredentialHelper = [
  '-c',
  'credential.helper=',
  '-c',
  'credential.https://github.com.helper=!gh auth git-credential',
];

export function git(checkout: string, args: string[], env: Environment, trim = true): string {
  const transport = args[0] === 'fetch' || args[0] === 'remote';
  const output = execFileSync(
    'git',
    ['-C', checkout, '-c', 'core.hooksPath=/dev/null', ...(args[0] === 'fetch' ? githubCredentialHelper : []), ...args],
    {
      env: transport ? gitTransportEnvironment(env) : isolatedGitEnvironment(env),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024,
      timeout: 5 * 60_000,
    },
  );
  return trim ? output.trim() : output;
}

export function remoteMatches(checkout: string, remote: string, repository: string, env: Environment): boolean {
  const origin = git(checkout, ['remote', 'get-url', remote], env).replace(/\.git$/i, '');
  const parsed = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/]+)\/([^/]+)$/i.exec(
    origin,
  );
  return parsed !== null && `${parsed[1]}/${parsed[2]}`.toLowerCase() === repository.toLowerCase();
}

export function acquireImportLock(checkout: string): string {
  const lock = join(checkout, '.git', 'ogm-import.lock');
  try {
    mkdirSync(lock);
    return lock;
  } catch {
    throw new CommandError('import is locked; inspect any running import or build before removing the lock');
  }
}

export function canonicalCheckout(path: string): string {
  try {
    return realpathSync(resolve(path));
  } catch {
    throw new CommandError('cannot read a valid import record in this checkout');
  }
}

export function sourceChanged(checkout: string, artifact: string, env: Environment): boolean {
  if (git(checkout, ['status', '--porcelain', '--untracked-files=no'], env)) return true;
  return git(checkout, ['ls-files', '--others', '--exclude-standard', '-z'], env, false)
    .split('\0')
    .filter(Boolean)
    .some((path) => path !== artifact && !path.startsWith(`${artifact}/`));
}

export function ignoredInputs(checkout: string, artifact: string, env: Environment): string[] {
  const roots = git(
    checkout,
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    env,
    false,
  )
    .split('\0')
    .filter(Boolean);
  return expandIgnoredInputs(checkout, artifact, roots);
}

export function hasSubmodules(checkout: string, env: Environment): boolean {
  return git(checkout, ['ls-files', '--stage', '-z'], env, false)
    .split('\0')
    .some((entry) => entry.startsWith('160000 '));
}
