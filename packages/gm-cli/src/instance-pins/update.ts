import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { writePinRecord } from '@ogm/game-repo-template/host-pin-record';
import { writeInstancePin } from '@ogm/game-repo-template/instance-pin';
import { buildInstance, instancePinRecord, type BuiltInstance } from '@ogm/game-repo-template/instance-pin-build';
import { INSTANCE_PIN, readInstancePin } from '@ogm/game-repo-template/instance-pin-record';

import { CommandError } from '../command.js';
import { splitGit, type SplitGit } from '../game-split/git.js';
import { publishSandboxEnv } from '../publish-sandbox.js';
import { workingLayout } from './layout.js';
import { cloneAddress } from './repository.js';

export type InstanceUpdate = {
  repository: string;
  /** games/<slug>, or empty for a game with its own repository. */
  folder: string;
  from: string;
  changed: string[];
  status: 'current' | 'held' | 'pull-open' | 'would-open' | 'opened' | 'failed';
  detail?: string;
};

export type UpdateOptions = {
  instance: string;
  repositories: string[];
  held: ReadonlySet<string>;
  apply: boolean;
  /** An empty private directory. */
  scratch: string;
  records: string;
  env: NodeJS.ProcessEnv;
  address?: (repository: string) => string;
  /** Runs `gh`. */
  github: (args: string[]) => string;
};

type Game = { folder: string; slug: string; pin: ReturnType<typeof readInstancePin> };
const HEAD = 'refs/remotes/origin/HEAD';
const short = (sha: string) => sha.slice(0, 12);

/** A clone with only what a lockfile update reads: every manifest, and the archives those manifests name. */
function cloneGames(options: UpdateOptions, repository: string, directory: string): SplitGit {
  const address = (options.address ?? cloneAddress)(repository);
  splitGit(options.scratch, options.env).bytes([
    'clone',
    '--quiet',
    '--no-checkout',
    '--no-tags',
    '--filter=blob:none',
    '--',
    address,
    directory,
  ]);
  return splitGit(directory, options.env);
}

function pinnedGames(git: SplitGit, repository: string): Game[] {
  const text = git.text(['ls-tree', '-r', '--name-only', HEAD]);
  return text.split('\n').flatMap((path): Game[] => {
    const match = /^(?:ogm\/|(games\/([a-z0-9-]+))\/)?vendor\/instance\.json$/u.exec(path);
    if (!match) return [];
    const pin = readInstancePin(git.text(['show', `${HEAD}:${path}`]));
    return [{ folder: match[1] ?? '', slug: match[2] ?? repository.split('/')[1]!, pin }];
  });
}

function checkOut(git: SplitGit, branch: string): void {
  const manifests = git
    .text(['ls-tree', '-r', '--name-only', HEAD])
    .split('\n')
    .filter((path) => /^(?:(?:games|packages|ogm)\/(?:[^/]+\/)?)?package\.json$/u.test(path));
  const archives = manifests.flatMap((path) => {
    const base = path.slice(0, -'package.json'.length);
    return [...git.text(['show', `${HEAD}:${path}`]).matchAll(/"file:([^"]+)\/[^/"]+\.tgz"/gu)].map(
      ([, folder]) => `${new URL(folder!, `file:///${base}`).pathname}/`,
    );
  });
  const files = ['/*', '!/*/', 'package.json', 'gm.manifest.json', '/ogm/*', '!/ogm/*/', 'vendor/instance.json'];
  git.bytes(['sparse-checkout', 'set', '--no-cone', '--', ...files, '/packages/', ...new Set(archives)]);
  git.bytes(['-c', 'core.hooksPath=/dev/null', 'checkout', '--quiet', '--force', '-B', branch, HEAD]);
}

function body(game: Game, built: BuiltInstance, changed: string[], instance: string): string {
  const range = `${short(game.pin.sha)}...${short(built.sha)}`;
  return [
    `${changed.map((name) => `\`${name}\``).join(', ')} changed in ${instance}: https://github.com/${instance}/compare/${range}`,
    'Opened by `gm games instance-update`. The host recorded these archives from its own build. This game only: merge when its own checks pass, close to keep the present version.',
  ].join('\n\n');
}

async function openPull(
  options: UpdateOptions,
  repository: string,
  git: SplitGit,
  directory: string,
  game: Game,
  built: BuiltInstance,
  changed: string[],
) {
  const names = Object.keys(game.pin.packages);
  const branch = `instance-update/${game.slug}/${short(built.sha)}`;
  checkOut(git, branch);
  const { folder, lockRoot } = workingLayout(directory, game.folder);
  await writeInstancePin({
    ...{ game: folder, lockRoot, built, names },
    env: publishSandboxEnv(options.env, options.scratch),
  });
  writePinRecord(INSTANCE_PIN, options.records, instancePinRecord(built, names));
  git.bytes(['add', '--all', '--sparse']);
  const title = `${game.slug}: shared packages at ${short(built.sha)}`;
  git.bytes(['-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--no-gpg-sign', '-m', title]);
  git.bytes(['-c', 'core.hooksPath=/dev/null', 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`]);
  const text = body(game, built, changed, options.instance);
  return options.github(['pr', 'create', '--repo', repository, '--head', branch, '--title', title, '--body', text]);
}

/** One pull request for each game that uses a changed package; a game never waits for another game's update. */
export async function updateInstancePins(options: UpdateOptions): Promise<{ sha: string; updates: InstanceUpdate[] }> {
  const build = join(options.scratch, 'build');
  mkdirSync(build);
  const repository = (options.address ?? cloneAddress)(options.instance);
  const built = await buildInstance({ repository, scratch: build });
  const updates: InstanceUpdate[] = [];
  for (const [index, name] of options.repositories.entries()) {
    const directory = join(options.scratch, `games-${index}`);
    const git = cloneGames(options, name, directory);
    const pulls = JSON.parse(
      options.github(['pr', 'list', '--repo', name, '--state', 'open', '--limit', '1000', '--json', 'headRefName,url']),
    ) as { headRefName: string; url: string }[];
    for (const game of pinnedGames(git, name)) {
      const { sha: from, packages } = game.pin;
      const changed = Object.keys(packages).filter(
        (key) => built.packages.get(key)?.content !== packages[key]!.content,
      );
      const open = pulls.find(({ headRefName }) => headRefName.startsWith(`instance-update/${game.slug}/`));
      const report = (status: InstanceUpdate['status'], detail?: string) =>
        updates.push({ repository: name, folder: game.folder, from, changed, status, ...(detail ? { detail } : {}) });
      const gone = changed.filter((key) => !built.packages.has(key));
      if (options.held.has(game.slug)) report('held');
      else if (changed.length === 0) report('current');
      else if (gone.length) report('failed', `${gone.join(', ')} is no longer in ${options.instance}`);
      else if (open) report('pull-open', open.url);
      else if (!options.apply) report('would-open');
      else
        try {
          report('opened', (await openPull(options, name, git, directory, game, built, changed)).trim());
        } catch (error) {
          /* The next game's update must not wait for this one. */
          if (!(error instanceof Error)) throw error;
          report('failed', error.message);
        }
    }
  }
  if (updates.length === 0) throw new CommandError('no game in these repositories pins an instance package');
  return { sha: built.sha, updates };
}
