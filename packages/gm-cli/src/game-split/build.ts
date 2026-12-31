import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCorePinRecord } from '@ogm/game-repo-template/core-pin-build';
import { writeCorePinRecord } from '@ogm/game-repo-template/core-pin-record';
import { CommandError } from '../command.js';
import { publishBuildArgs } from '../publish-build-args.js';
import { publishSandboxEnv } from '../publish-sandbox.js';
import { publishSparsePaths } from '../publish-worktree.js';
import { splitGit, type SplitGit } from './git.js';
import type { SplitSource } from './source.js';

type Manifest = { scripts?: Record<string, string>; dependencies?: object; devDependencies?: object };

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): void {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (result.status === 0) return;
  const output = `${result.error?.message ?? ''}\n${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-25);
  throw new CommandError(`${command} ${args.join(' ')} failed in ${cwd}:\n${output.join('\n')}`);
}

/** The one core commit the game's package.json pins, as the shared repository vendors it. */
export function pinnedCore(manifest: string): { short: string; packages: string[] } {
  const { dependencies, devDependencies } = JSON.parse(manifest) as Manifest;
  const pins = Object.entries({ ...dependencies, ...devDependencies }).flatMap(([name, value]) => {
    const short = /\/vendor\/core\/([0-9a-f]{12})\//u.exec(String(value))?.[1];
    return short ? [{ name, short }] : [];
  });
  const [short, ...others] = [...new Set(pins.map((pin) => pin.short))];
  if (!short || others.length)
    throw new CommandError(
      `the game must pin exactly one core commit, not ${pins.length ? pins.map((pin) => pin.short).join(', ') : 'none'}`,
    );
  return { short, packages: pins.map(({ name }) => name) };
}

/**
 * Pins the same core commit the way a standalone game does: this host builds it from core main, with that commit's
 * own packing code. The host's record of those bytes goes to `records`, not to the real ~/.config/ogm/core-pins.
 */
export async function pinCore(options: {
  game: string;
  core: string;
  short: string;
  packages: string[];
  work: string;
  records: string;
  env: NodeJS.ProcessEnv;
}): Promise<string> {
  const { game, core, short, packages, work, records, env } = options;
  const checkout = splitGit(core, env);
  if (!checkout.ok(['cat-file', '-e', `${short}^{commit}`]))
    throw new CommandError(`core ${short} is not in ${core}; fetch core main there or pass --core <checkout>`);
  const sha = checkout.text(['rev-parse', `${short}^{commit}`]);
  mkdirSync(work);
  const roots = [...new Set(['@gm/sdk', '@ogm/contracts', ...packages])];
  writeCorePinRecord(records, await buildCorePinRecord({ sha, packages: roots, scratch: work, coreRoot: core }));
  run('node', [join(work, 'core/packages/game-repo-template/dist/bump-standalone.js'), sha, game], work, env);
  return sha;
}

/** The game's own scripts get the variables a release build gets, so none of the caller's credentials. */
const pnpm = (args: string[], cwd: string, env: NodeJS.ProcessEnv) =>
  run('pnpm', args, cwd, publishSandboxEnv(env, join(cwd, 'node_modules')));

function build(folder: string, standalone: boolean, env: NodeJS.ProcessEnv): string {
  const { scripts } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Manifest;
  pnpm(publishBuildArgs(scripts?.build ?? '', standalone, false), folder, env);
  return join(folder, 'dist');
}

const INSTALL = ['install', '--frozen-lockfile', '--prefer-offline'];

/** Builds the game where it is today: a worktree of the shared repository with only what this game's build reads. */
export function buildOldLayout(source: SplitSource, slug: string, directory: string, env: NodeJS.ProcessEnv): string {
  const { git, main } = source;
  const games = git.text(['ls-tree', '--name-only', `${main}:games`]).split('\n');
  const folders = games.filter((name) => git.ok(['cat-file', '-e', `${main}:games/${name}/package.json`]));
  const sparse = publishSparsePaths(`games/${slug}`, slug, git.text(['show', `${main}:package.json`]), folders);
  if (!sparse) throw new CommandError('the shared repository is not a Game Maker instance repository');
  git.bytes(['worktree', 'add', '--quiet', '--detach', '--no-checkout', directory, main]);
  const worktree = splitGit(directory, env);
  worktree.bytes(['sparse-checkout', 'set', '--cone', '--', ...sparse]);
  worktree.bytes(['reset', '--quiet', '--hard', main]);
  pnpm(INSTALL, directory, env);
  return build(join(directory, 'games', slug), false, env);
}

/**
 * Builds the new repository and names the files the build leaves outside dist/ and generated/. A release from a
 * repository of its own refuses those, although the shared repository allows them.
 */
export function buildNewLayout(git: SplitGit, directory: string, env: NodeJS.ProcessEnv) {
  pnpm(INSTALL, directory, env);
  const dist = build(directory, true, env);
  const allowed = ['node_modules', 'dist', 'generated', 'public/a', 'public/assets'];
  const paths = ['--', '.', ...allowed.map((path) => `:(exclude)${path}/**`)];
  const left = [
    ...git.text(['ls-files', '--others', ...paths]).split('\n'),
    ...git.text(['diff', '--name-only', 'HEAD', ...paths]).split('\n'),
  ];
  return { dist, stray: left.filter(Boolean) };
}
