import { spawnSync } from 'node:child_process';

import { z } from 'zod';

import {
  githubCredentialHelper,
  gitTransportEnvironment,
  isolatedGitEnvironment,
  type Environment,
} from './checkout.js';
import { ImportBlocked, type StageInput } from './flow.js';

const repository = z.object({
  full_name: z.string(),
  id: z.number().int().positive(),
  visibility: z.string(),
  fork: z.boolean(),
  description: z.string().nullable(),
});

class GitHubImportError extends Error {
  constructor(readonly status: number) {
    super('GitHub import operation did not return success');
  }
}

export function github(env: Environment, endpoint: string, method = 'GET', fields: string[] = []): unknown {
  const response = spawnSync(
    'gh',
    ['api', '--hostname', 'github.com', '--include', '--method', method, endpoint, ...fields],
    {
      env: { ...gitTransportEnvironment(env), GH_PROMPT_DISABLED: '1' },
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
    },
  );
  const boundary = /\r?\n\r?\n/u.exec(response.stdout ?? '');
  const status = /^HTTP\/\S+ (\d{3})\b/u.exec(response.stdout ?? '')?.[1];
  if (status === '404' && method === 'GET') return undefined;
  if (response.status !== 0 || !boundary || !status) throw new GitHubImportError(boundary ? Number(status) : 0);
  const body = response.stdout.slice(boundary.index + boundary[0].length).trim();
  return body ? JSON.parse(body) : null;
}

const marker = ({ plan }: StageInput) => `OGM import ${plan.id} ${plan.planDigest}`;

export function identifyRepository(input: StageInput, env: Environment) {
  const expected = input.plan.target.repository;
  const response = github(env, `repos/${expected}`);
  if (response === undefined) return undefined;
  const target = repository.parse(response);
  if (
    target.full_name.toLowerCase() !== expected ||
    target.visibility !== 'private' ||
    target.fork ||
    target.description !== marker(input) ||
    (input.results.provision && target.id !== input.results.provision.id)
  )
    throw new ImportBlocked('repository_collision');
  return { repository: expected, id: target.id, visibility: 'private' as const };
}

export async function createRepository(input: StageInput, env: Environment) {
  const existing = identifyRepository(input, env);
  if (existing) throw new ImportBlocked('repository_collision');
  const [owner, name] = input.plan.target.repository.split('/') as [string, string];
  const account = z.object({ login: z.string() }).parse(github(env, 'user'));
  if (account.login.toLowerCase() !== owner) throw new ImportBlocked('host_required');
  await input.beginWrite();
  try {
    github(env, 'user/repos', 'POST', [
      '-f',
      `name=${name}`,
      '-F',
      'private=true',
      '-F',
      'auto_init=false',
      '-f',
      `description=${marker(input)}`,
    ]);
  } catch (error) {
    if (error instanceof GitHubImportError && (error.status === 401 || error.status === 403))
      throw new ImportBlocked('host_required', true);
    throw error;
  }
  const created = identifyRepository(input, env);
  if (!created) throw new Error('cannot reconcile repository creation');
  return created;
}

const branch = z.object({ commit: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/u) }) });
export function targetHead(input: StageInput, env: Environment) {
  if (!identifyRepository(input, env)) throw new ImportBlocked('repository_collision');
  const response = github(env, `repos/${input.plan.target.repository}/branches/main`);
  return response === undefined ? undefined : branch.parse(response).commit.sha;
}

export async function disableImportActions(input: StageInput, env: Environment) {
  if (!identifyRepository(input, env)) throw new ImportBlocked('repository_collision');
  const path = `repos/${input.plan.target.repository}/actions/permissions`;
  const disabled = z.object({ enabled: z.literal(false) });
  if (disabled.safeParse(github(env, path)).success) return;
  await input.beforeSideEffect();
  github(env, path, 'PUT', ['-F', 'enabled=false']);
  if (!disabled.safeParse(github(env, path)).success) throw new Error('cannot verify isolated import repository');
}

/** Isolate candidate plumbing and allow credentials only on GitHub transport commands. */
export function candidateGit(cwd: string, env: Environment, args: string[], stdin?: Uint8Array) {
  const transport = args[0] === 'push' || args[0] === 'fetch';
  const result = spawnSync(
    'git',
    [
      '-C',
      cwd,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'protocol.file.allow=never',
      ...(transport ? githubCredentialHelper : []),
      ...args,
    ],
    {
      input: stdin,
      encoding: 'utf8',
      timeout: 5 * 60_000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...(transport ? gitTransportEnvironment(env) : isolatedGitEnvironment(env)),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_NAME: 'Open Game Maker Import',
        GIT_AUTHOR_EMAIL: 'ogm-import@users.noreply.github.com',
        GIT_COMMITTER_NAME: 'Open Game Maker Import',
        GIT_COMMITTER_EMAIL: 'ogm-import@users.noreply.github.com',
      },
    },
  );
  if (result.status !== 0) throw new Error('candidate Git operation did not return success');
  return result.stdout.trim();
}
