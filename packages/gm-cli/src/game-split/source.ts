import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';
import { CommandError, UsageError } from '../command.js';
import { splitGit, type SplitGit } from './git.js';

const MAIN = 'refs/ogm/main';

export type SplitSource = {
  /** A private bare clone; the checkout it came from is only read. */
  git: SplitGit;
  directory: string;
  /** owner/name of the shared repository. */
  repo: string;
  main: string;
  /** Released commits by tag, `<slug>/v<version>`. */
  releases: Map<string, string>;
};

/**
 * Clones the shared repository. A clone of a local checkout links its objects, so it needs no space; main and the
 * game's release tags then come from that checkout's own origin, because the checkout may be behind.
 */
export function cloneSource(source: string, slug: string, directory: string, env: NodeJS.ProcessEnv): SplitSource {
  const checkout = splitGit(source, env);
  let origin: string;
  try {
    origin = checkout.text(['config', '--get', 'remote.origin.url']);
  } catch {
    throw new UsageError(`${source} is not a checkout with an origin`, 'pass --source <checkout of the shared repo>');
  }
  const repo = githubCheckoutRepository(origin);
  if (!repo) throw new UsageError('the origin of --source is not a GitHub repository', 'gm help games split');
  if (checkout.text(['rev-parse', '--is-shallow-repository']) !== 'false')
    throw new UsageError(`${source} is a shallow checkout`, 'pass a checkout with full history');
  checkout.bytes(['clone', '--quiet', '--bare', '--local', '--no-tags', source, directory]);
  const git = splitGit(directory, env);
  git.bytes([
    ...['fetch', '--quiet', '--no-tags', origin],
    `+refs/heads/main:${MAIN}`,
    `+refs/tags/${slug}/v*:refs/tags/${slug}/v*`,
  ]);
  const main = git.text(['rev-parse', MAIN]);
  if (!git.ok(['cat-file', '-e', `${main}:games/${slug}/package.json`]))
    throw new UsageError(`${repo} has no games/${slug}/package.json on main`, 'check the slug');
  const tags = git.text(['for-each-ref', '--format=%(refname:lstrip=2) %(objectname) %(*objectname)', 'refs/tags/']);
  const releases = new Map(
    tags
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [tag, object, peeled] = line.split(' ');
        return [tag!, peeled || object!] as const;
      }),
  );
  return { git, directory, repo, main, releases };
}

/** Puts the rewritten main and release tags, and only their objects, into a repository of their own. */
export function createRepository(
  source: SplitSource,
  commits: ReadonlyMap<string, string | null>,
  directory: string,
  env: NodeJS.ProcessEnv,
): SplitGit {
  const head = commits.get(source.main);
  if (!head) throw new CommandError('the history of the game is empty');
  source.git.bytes(['update-ref', 'refs/split/heads/main', head]);
  for (const [tag, sha] of source.releases) {
    const moved = commits.get(sha);
    if (moved) source.git.bytes(['update-ref', `refs/split/tags/${tag}`, moved]);
  }
  source.git.bytes(['init', '--quiet', '--initial-branch=main', directory]);
  const git = splitGit(directory, env);
  git.bytes([
    ...['fetch', '--quiet', '--no-tags', source.directory],
    '+refs/split/heads/*:refs/remotes/split/*',
    '+refs/split/tags/*:refs/tags/*',
  ]);
  git.bytes(['reset', '--quiet', '--hard', 'refs/remotes/split/main']);
  git.bytes(['update-ref', '-d', 'refs/remotes/split/main']);
  return git;
}

/**
 * Every commit the database can hold for this game: the main line, which all builds come from, and each release tag.
 * Commits from before the game existed have no place in its repository and are left out.
 */
export function releaseCommitMap(source: SplitSource, commits: ReadonlyMap<string, string | null>) {
  const line = source.git.text(['rev-list', '--first-parent', source.main]).split('\n');
  const map: Record<string, string> = {};
  for (const sha of [...line, ...source.releases.values()]) {
    const moved = commits.get(sha);
    if (moved) map[sha] = moved;
  }
  return map;
}
