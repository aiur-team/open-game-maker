import { access, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { CommitIdentity } from './github.js';
import { branchFor, readCorePin, shortSha } from './pin.js';
import { updateStandalone, type StandaloneBump } from './standalone.js';

export type CommandResult = { readonly code: number; readonly stdout: string; readonly stderr: string };

export type CommandOptions = { readonly cwd: string; readonly env: Record<string, string> };

export type RunCommand = (file: string, args: readonly string[], options: CommandOptions) => Promise<CommandResult>;

export type BumpOutcome =
  | { readonly status: 'no-script' }
  | { readonly status: 'no-change'; readonly pin: string }
  | { readonly status: 'pushed'; readonly pin: string; readonly branch: string; readonly reused: boolean };

export type BumpInput = {
  readonly repo: string;
  readonly base: string;
  readonly targetSha: string;
  readonly workRoot: string;
  readonly token: string;
  readonly identity: CommitIdentity;
  readonly run: RunCommand;
  readonly standalone?: StandaloneBump;
};

/**
 * The clone-and-push environment. The token reaches git through the helper's environment, never through
 * argv, so it stays out of `ps` output and the journal.
 */
export function gitAuthEnv(token: string, base?: NodeJS.ProcessEnv): Record<string, string> {
  // The inherited environment goes to the child untouched (git needs PATH and the unit's own variables);
  // no value is read here.
  // eslint-disable-next-line no-restricted-properties
  const source: NodeJS.ProcessEnv = base ?? process.env;
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) if (value !== undefined) env[name] = value;
  env.GIT_TERMINAL_PROMPT = '0';
  env.OGM_CORE_BUMP_GIT_TOKEN = token;
  env.GIT_CONFIG_COUNT = '1';
  env.GIT_CONFIG_KEY_0 = 'credential.helper';
  env.GIT_CONFIG_VALUE_0 =
    '!f() { test "$1" = get || return 0; echo username=x-access-token; echo "password=$OGM_CORE_BUMP_GIT_TOKEN"; }; f';
  return env;
}

function checkoutDir(workRoot: string, repo: string): string {
  return join(workRoot, repo.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
}

async function must(run: RunCommand, file: string, args: readonly string[], options: CommandOptions, what: string) {
  const result = await run(file, args, options);
  if (result.code !== 0) {
    const detail = `${result.stderr}${result.stdout}`.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 400);
    throw new Error(`${what} failed (exit ${result.code})${detail === '' ? '' : `: ${detail}`}`);
  }
  return result;
}

async function updateInstance(input: BumpInput, checkout: CommandOptions): Promise<boolean> {
  const script = join(checkout.cwd, 'scripts', 'bump-core.sh');
  if (
    !(await access(script).then(
      () => true,
      () => false,
    ))
  )
    return false;
  await must(input.run, 'bash', ['scripts/bump-core.sh', input.targetSha], checkout, 'scripts/bump-core.sh');
  const text = await readFile(join(checkout.cwd, 'vendor', 'core.json'), 'utf8').catch(() => null);
  if (text === null) throw new Error('scripts/bump-core.sh left no vendor/core.json');
  const read = readCorePin(text);
  if (!read.ok) throw new Error(`scripts/bump-core.sh wrote an unreadable vendor/core.json: ${read.reason}`);
  if (read.pin.sha !== input.targetSha.toLowerCase()) {
    throw new Error(`scripts/bump-core.sh pinned ${shortSha(read.pin.sha)}, not ${shortSha(input.targetSha)}`);
  }
  return true;
}

async function standalonePaths(run: RunCommand, checkout: CommandOptions, mode: StandaloneBump['mode']) {
  const { stdout } = await must(
    run,
    'git',
    ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'],
    checkout,
    'git status',
  );
  const paths = stdout
    .split('\0')
    .filter(Boolean)
    .map((entry) => entry.slice(3));
  const tracked = new Set([
    'package.json',
    'pnpm-lock.yaml',
    mode === 'vendor' ? 'vendor/core.json' : 'vendor/core-packages.json',
  ]);
  if (mode === 'registry') tracked.add('.npmrc');
  for (const path of paths) {
    if (tracked.has(path)) continue;
    if (mode === 'vendor' && /^vendor\/core\/[0-9a-f]{12}\/(?:core\.json|[A-Za-z0-9_.-]+\.tgz)$/.test(path)) continue;
    throw new Error(`the standalone bump changed ${path} outside its package, lock and pin files`);
  }
  return paths;
}

/** Build and verify a bump in an isolated clone before creating or reusing a remote branch. */
export async function bumpInstance(input: BumpInput): Promise<BumpOutcome> {
  const dir = checkoutDir(input.workRoot, input.repo);
  const env = gitAuthEnv(input.token);
  if (input.standalone) {
    env.GIT_CONFIG_COUNT = '2';
    env.GIT_CONFIG_KEY_1 = 'core.hooksPath';
    env.GIT_CONFIG_VALUE_1 = '/dev/null';
  }
  const cwd = { cwd: input.workRoot, env };

  await rm(dir, { recursive: true, force: true });
  await mkdir(input.workRoot, { recursive: true });
  await must(
    input.run,
    'git',
    ['clone', '--depth', '1', '--branch', input.base, `https://github.com/${input.repo}.git`, dir],
    cwd,
    `clone ${input.repo}`,
  );

  const inClone = { cwd: dir, env };
  const pin = input.targetSha.toLowerCase();
  if (input.standalone) {
    await updateStandalone({
      dir,
      workRoot: input.workRoot,
      targetSha: pin,
      bump: input.standalone,
      run: input.run,
      gitEnv: env,
    });
  } else if (!(await updateInstance(input, inClone))) {
    return { status: 'no-script' };
  }

  const paths = input.standalone && (await standalonePaths(input.run, inClone, input.standalone.mode));
  if (paths && paths.length === 0) return { status: 'no-change', pin };
  const stage = paths ? ['add', '--all', '--', ...paths] : ['add', '--all'];

  const branch = branchFor(input.targetSha);
  const remote = await must(input.run, 'git', ['ls-remote', '--heads', 'origin', branch], inClone, 'git ls-remote');
  // An earlier tick that pushed and then failed to open the pull request leaves the branch in place. Reuse it
  // rather than pushing the same commit again, which git would refuse.
  if (remote.stdout.trim() !== '') {
    if (input.standalone) {
      await must(input.run, 'git', stage, inClone, 'git add');
      await must(
        input.run,
        'git',
        ['fetch', '--depth', '1', 'origin', `refs/heads/${branch}`],
        inClone,
        'fetch existing bump',
      );
      await must(
        input.run,
        'git',
        ['diff', '--cached', '--quiet', 'FETCH_HEAD', '--'],
        inClone,
        'verify existing bump tree',
      );
    }
    return { status: 'pushed', pin, branch, reused: true };
  }

  if (!paths) {
    const status = await must(input.run, 'git', ['status', '--porcelain'], inClone, 'git status');
    if (status.stdout.trim() === '') return { status: 'no-change', pin };
  }

  await must(input.run, 'git', stage, inClone, 'git add');
  await must(
    input.run,
    'git',
    [
      '-c',
      `user.name=${input.identity.name}`,
      '-c',
      `user.email=${input.identity.email}`,
      'commit',
      '--message',
      `Bump Game Maker core to ${shortSha(input.targetSha)}`,
    ],
    inClone,
    'git commit',
  );

  await must(input.run, 'git', ['push', 'origin', `HEAD:refs/heads/${branch}`], inClone, 'git push');
  return { status: 'pushed', pin, branch, reused: false };
}
