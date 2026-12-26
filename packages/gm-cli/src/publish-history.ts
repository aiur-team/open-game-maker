import { createHash } from 'node:crypto';
import { CommandError } from './command.js';
import { movedCommit, type RepoMove } from './release-commit-map.js';

export type ReleaseGit = (args: string[]) => { ok: boolean; out: string; err: string };

export function releasePaths(repoPath: string): string[] {
  return repoPath ? [repoPath, 'packages', 'vendor', 'pnpm-lock.yaml'] : ['.'];
}

const missingEntry = (move: RepoMove, sha: string) =>
  new CommandError(
    `This game moved from ${move.oldRepo} to ${move.newRepo}, and its released commit ${sha} is not in ${move.file}. If that release was made before the move, write the map again with \`gm games split\`, or add "${sha}" to its commits with the last commit of the new repository that the release contained. If it was made after the move, fetch the commit and check its release tag.`,
  );

function taggedCommit(git: ReleaseGit, tag: string): string | null {
  if (!/^[A-Za-z0-9._/-]+$/u.test(tag) || tag.includes('..')) return null;
  const local = `refs/tags/${tag}`;
  let result = git(['rev-parse', '--verify', `${local}^{commit}`]);
  if (!result.ok) {
    const ref = `refs/ogm/release-boundary/${createHash('sha256').update(tag).digest('hex')}`;
    const fetched = git(['fetch', '--no-tags', 'origin', `${local}:${ref}`]);
    if (fetched.ok) result = git(['rev-parse', '--verify', `${ref}^{commit}`]);
  }
  const found = result.out.trim();
  return result.ok && /^[a-f0-9]{40}$/u.test(found) ? found : null;
}

/**
 * A legacy rollback has no stored commit; the annotated release tag names the restore commit. A moved game's stored
 * commit is first translated to its new repository, where its release tag names the same commit.
 */
export function resolveReleaseSource(
  git: ReleaseGit,
  releaseId: string | null,
  stored: string | null,
  tag: string | null,
  move?: RepoMove | null,
) {
  if (!releaseId) return null;
  const sha = movedCommit(move, stored);
  const translated = sha !== stored;
  const present = !!sha && /^[a-f0-9]{40}$/u.test(sha) && git(['cat-file', '-e', `${sha}^{commit}`]).ok;
  if (present && !translated) return sha;
  const found = tag ? taggedCommit(git, tag) : null;
  if (found && (!sha || sha === found)) return found;
  if (move && stored && !translated) throw missingEntry(move, stored);
  if (found)
    throw new CommandError(
      translated
        ? `The release tag ${tag} names ${found}, but ${move!.file} translates its commit ${stored} to ${sha}. Correct the map or the tag.`
        : 'The release tag does not match the stored source commit.',
    );
  if (present) return sha;
  throw new CommandError('The previous release commit is unavailable. Fetch its release tag before publishing.');
}

/** The first release of a game starts when its own folder appeared, not at the instance repository's root. */
export function firstGameBoundary(git: ReleaseGit, head: string, repoPath: string): string | null {
  if (!repoPath) return null;
  const commits = git(['log', '--first-parent', '--reverse', '--format=%H', head, '--', repoPath]);
  const first = commits.out.split('\n').find(Boolean);
  if (!commits.ok || !first || !/^[a-f0-9]{40}$/u.test(first))
    throw new CommandError('Could not find the beginning of this game’s history.');
  const parents = git(['rev-list', '--parents', '-n', '1', first]);
  const [commit, parent] = parents.out.trim().split(' ');
  if (!parents.ok || commit !== first) throw new CommandError('Could not read the beginning of this game’s history.');
  if (!parent) {
    const shallow = git(['rev-parse', '--is-shallow-repository']);
    if (!shallow.ok || shallow.out.trim() !== 'false')
      throw new CommandError('Release history is incomplete; fetch the missing commits before publishing.');
  }
  return parent ?? null;
}

/** Locate the mainline commit containing a previously released squash-merged branch. */
export function releaseBoundary(git: ReleaseGit, base: string | null, head: string, paths: string[]): string | null {
  if (!base || git(['merge-base', '--is-ancestor', base, head]).ok) return base;
  const common = git(['merge-base', base, head]);
  const fork = common.out.trim();
  if (!common.ok || !/^[a-f0-9]{40}$/u.test(fork))
    throw new CommandError('The previous release has no common history with this build.');
  const changed = git(['diff', '--name-only', '-z', fork, base, '--', ...paths]);
  if (!changed.ok) throw new CommandError('Could not compare the previous release with this build.');
  const files = changed.out.split('\0').filter(Boolean);
  if (!files.length) return fork;
  const commits = git(['log', '--first-parent', '--reverse', '--format=%H', `${fork}..${head}`, '--', ...paths]);
  if (!commits.ok) throw new CommandError('Could not find the previous release in main history.');
  for (const candidate of commits.out.split('\n').filter(Boolean)) {
    const exact = git(['diff', '--quiet', base, candidate, '--', ...files]);
    if (exact.ok) return candidate;
    if (exact.err) throw new CommandError('Could not compare a squash merge with the previous release.');
    // A merge tree proves that bringing in the released branch would not change any of its relevant files.
    // Line-count signatures can match an identical edit in a different function and are unsafe here.
    const merged = git(['merge-tree', '--write-tree', '-z', candidate, base]);
    const [tree, ...records] = merged.out.split('\0');
    const conflicts = records.slice(0, records.indexOf('') < 0 ? records.length : records.indexOf(''));
    const relevantConflict = conflicts.some((record) => files.includes(record.slice(record.indexOf('\t') + 1)));
    if (
      tree &&
      /^[a-f0-9]{40}$/u.test(tree) &&
      !relevantConflict &&
      git(['diff', '--quiet', candidate, tree, '--', ...files]).ok
    )
      return candidate;
  }
  throw new CommandError('Could not match the previous release to a squash merge; rebuild from a verified release.');
}
