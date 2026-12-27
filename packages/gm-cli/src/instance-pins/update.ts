import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

import { writePinRecord } from '@ogm/game-repo-template/host-pin-record';
import { writeInstancePin } from '@ogm/game-repo-template/instance-pin';
import { buildInstance, instancePinRecord, type BuiltInstance } from '@ogm/game-repo-template/instance-pin-build';
import { INSTANCE_PIN, readInstancePin } from '@ogm/game-repo-template/instance-pin-record';

import { CommandError } from '../command.js';
import { splitGit, type SplitGit } from '../game-split/git.js';
import { cloneAddress } from './repository.js';

export type InstanceUpdate = {
  repository: string;
  /** games/<slug>, or empty for a game with its own repository. */
  folder: string;
  from: string;
  changed: string[];
  status: 'current' | 'held' | 'pull-open' | 'declined' | 'would-open' | 'opened' | 'failed';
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

type Pin = ReturnType<typeof readInstancePin>;
type Game = { folder: string; slug: string; pin: Pin };
type Pull = { headRefName: string; url: string };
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

function pinnedGames(git: SplitGit, repository: string): { folder: string; slug: string; path: string }[] {
  const text = git.text(['ls-tree', '-r', '--name-only', HEAD]);
  return text.split('\n').flatMap((path) => {
    const match = /^(?:ogm\/|(games\/([a-z0-9-]+))\/)?vendor\/instance\.json$/u.exec(path);
    return match ? [{ folder: match[1] ?? '', slug: match[2] ?? repository.split('/')[1]!, path }] : [];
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
  /* What a failed update of another game left behind. */
  git.bytes(['clean', '--quiet', '-ffdx']);
}

const updateBranch = (slug: string, { sha }: BuiltInstance) => `instance-update/${slug}/${short(sha)}`;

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
  const branch = updateBranch(game.slug, built);
  checkOut(git, branch);
  const work = mkdtempSync(join(options.scratch, 'lock-'));
  await writeInstancePin({ checkout: directory, game: game.folder, built, names, work, env: options.env });
  writePinRecord(INSTANCE_PIN, options.records, instancePinRecord(built, names));
  const own = game.folder ? [game.folder, 'pnpm-lock.yaml'] : ['.'];
  git.bytes(['add', '--all', '--sparse', '--', ...own]);
  const title = `${game.slug}: shared packages at ${short(built.sha)}`;
  git.bytes(['-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--no-gpg-sign', '-m', title]);
  git.bytes(['-c', 'core.hooksPath=/dev/null', 'push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${branch}`]);
  const text = body(game, built, changed, options.instance);
  return options.github(['pr', 'create', '--repo', repository, '--head', branch, '--title', title, '--body', text]);
}

function pulls(options: UpdateOptions, repository: string, ...filter: string[]): Pull[] {
  const list = ['pr', 'list', '--repo', repository, '--limit', '1000', '--json', 'headRefName,url', ...filter];
  return JSON.parse(options.github(list)) as Pull[];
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
    const open = pulls(options, name, '--state', 'open');
    for (const { folder, slug, path } of pinnedGames(git, name)) {
      const update: InstanceUpdate = { repository: name, folder, from: '', changed: [], status: 'current' };
      updates.push(update);
      try {
        const pin = readInstancePin(git.text(['show', `${HEAD}:${path}`]));
        const { sha: from, packages } = pin;
        const changed = Object.keys(packages).filter(
          (key) => built.packages.get(key)?.content !== packages[key]!.content,
        );
        Object.assign(update, { from, changed });
        const gone = changed.filter((key) => !built.packages.has(key));
        const waiting = open.find(({ headRefName }) => headRefName.startsWith(`instance-update/${slug}/`));
        if (options.held.has(slug)) update.status = 'held';
        else if (changed.length === 0) continue;
        else if (gone.length) throw new Error(`${gone.join(', ')} is no longer in ${options.instance}`);
        else if (waiting) Object.assign(update, { status: 'pull-open', detail: waiting.url });
        else {
          const [closed] = pulls(options, name, '--state', 'closed', '--head', updateBranch(slug, built));
          if (closed) Object.assign(update, { status: 'declined', detail: closed.url });
          else if (!options.apply) update.status = 'would-open';
          else {
            const url = await openPull(options, name, git, directory, { folder, slug, pin }, built, changed);
            Object.assign(update, { status: 'opened', detail: url.trim() });
          }
        }
      } catch (error) {
        /* The next game's update must not wait for this one. */
        if (!(error instanceof Error)) throw error;
        Object.assign(update, { status: 'failed', detail: error.message });
      }
    }
  }
  if (updates.length === 0) throw new CommandError('no game in these repositories pins an instance package');
  return { sha: built.sha, updates };
}
