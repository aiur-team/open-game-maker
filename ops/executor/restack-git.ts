import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import type { Pull } from './core-batch-github.ts';

export type Update = { pull: Pull; next: string };

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_COMMITTER_NAME: 'OGM Executor',
  GIT_COMMITTER_EMAIL: 'executor@localhost',
  GIT_EDITOR: 'true',
};

function gitBytes(repo: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-C',
      repo,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'credential.helper=!gh auth git-credential',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'rebase.updateRefs=false',
      '-c',
      'user.name=OGM Executor',
      '-c',
      'user.email=executor@localhost',
      ...args,
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5 * 60_000 },
  );
}

function git(repo: string, ...args: string[]) {
  return gitBytes(repo, ...args)
    .toString('utf8')
    .trim();
}

function ancestor(repo: string, from: string, to: string) {
  const result = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', from, to], { env });
  if (result.status !== 0 && result.status !== 1) throw new Error('could not verify stack ancestry');
  return result.status === 0;
}

export class RestackConflict extends Error {
  readonly pull: Pull;
  constructor(pull: Pull) {
    super(`PR #${pull.number} conflicts while restacking`);
    this.pull = pull;
  }
}

export class StackChanged extends Error {}

const bridgeMessage = 'OGM: preserve restack ancestry';
const refreshMessage = 'Refresh checks after restack';

function mergeBase(repo: string, left: string, right: string) {
  const bases = git(repo, 'merge-base', '--all', left, right).split('\n');
  if (bases.length !== 1) throw new StackChanged('stack has ambiguous ancestry');
  return bases[0];
}

function changedPaths(repo: string, left: string, right: string) {
  return new Set(
    gitBytes(
      repo,
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--ignore-submodules=none',
      '--name-only',
      '-z',
      left,
      right,
      '--',
    )
      .toString('latin1')
      .split('\0')
      .filter(Boolean),
  );
}

function carriesChanges(repo: string, base: string, expected: string, actual: string) {
  const different = changedPaths(repo, expected, actual);
  if ([...changedPaths(repo, base, expected)].every((path) => !different.has(path))) return true;
  try {
    const merged = git(repo, 'merge-tree', '--write-tree', `--merge-base=${base}`, expected, actual);
    return merged === git(repo, 'rev-parse', `${actual}^{tree}`);
  } catch {
    return false;
  }
}

function bridgeParents(repo: string, head: string) {
  const parents = git(repo, 'show', '-s', '--format=%P', head).split(' ');
  if (parents.length !== 2 || git(repo, 'show', '-s', '--format=%s', head) !== bridgeMessage) return;
  const [rebased, original] = parents;
  if (
    git(repo, 'rev-parse', `${head}^{tree}`) !== git(repo, 'rev-parse', `${rebased}^{tree}`) ||
    !carriesChanges(repo, mergeBase(repo, original, rebased), original, rebased)
  )
    return;
  return parents;
}

function replayBridges(repo: string, previous: string, target: string, pull: Pull) {
  const commits = git(repo, 'rev-list', '--first-parent', '--reverse', `${previous}..${pull.head.sha}`)
    .split('\n')
    .filter(Boolean);
  if (!commits.length || git(repo, 'show', '-s', '--format=%P', commits[0]).split(' ')[0] !== previous) {
    throw new StackChanged(`PR #${pull.number} has an unproven first-parent base`);
  }
  git(repo, 'checkout', '-q', '--detach', target);
  for (const commit of commits) {
    const parents = git(repo, 'show', '-s', '--format=%P', commit).split(' ');
    if (parents.length > 1) {
      if (!bridgeParents(repo, commit)) throw new RestackConflict(pull);
      continue;
    }
    git(repo, 'cherry-pick', '--allow-empty', '--empty=keep', commit);
  }
}

function originalBridgeHead(repo: string, parent: Pull, child: Pull) {
  const original = bridgeParents(repo, parent.head.sha)?.[1];
  return original && ancestor(repo, original, child.head.sha) ? original : undefined;
}

function retainHead(repo: string, rebased: string, original: string) {
  if (rebased === original)
    rebased = git(repo, 'commit-tree', `${original}^{tree}`, '-p', original, '-m', refreshMessage);
  return git(repo, 'commit-tree', `${rebased}^{tree}`, '-p', rebased, '-p', original, '-m', bridgeMessage);
}

function refreshReconciledStack(repo: string, main: string, stack: Pull[]): Update[] {
  const updated = new Map<string, Update>();
  for (const [index, pull] of stack.entries()) {
    let target = main;
    if (index > 0) {
      const parent = updated.get(pull.base.ref);
      if (
        !parent ||
        updated.has(pull.head.ref) ||
        pull.base.sha !== parent.pull.head.sha ||
        !ancestor(repo, parent.pull.head.sha, pull.head.sha)
      )
        throw new StackChanged(`PR #${pull.number} does not contain its current parent head`);
      target = parent.next;
    }
    let rebased = pull.head.sha;
    if (!ancestor(repo, target, pull.head.sha)) {
      // Preserve existing merge resolutions and put the integrated changes on the new first-parent path.
      let tree: string;
      try {
        tree = git(repo, 'merge-tree', '--write-tree', target, pull.head.sha);
      } catch (error) {
        if (error instanceof Error && 'status' in error && error.status === 1) throw new RestackConflict(pull);
        throw error;
      }
      rebased = git(repo, 'commit-tree', tree, '-p', target, '-m', refreshMessage);
    }
    updated.set(pull.head.ref, { pull, next: retainHead(repo, rebased, pull.head.sha) });
  }
  return [...updated.values()];
}

export function prepareStack(state: string, remote: string, main: string, parent: Pull, stack: Pull[]) {
  const repo = mkdtempSync(join(state, 'restack-'));
  const dispose = () => rmSync(repo, { recursive: true, force: true });
  try {
    git(repo, 'init', '-q', '--template=');
    const refs = [parent, ...stack].map((pull) => `refs/pull/${pull.number}/head:refs/restack/${pull.number}`);
    git(repo, 'fetch', '-q', '--no-tags', '--', remote, 'refs/heads/main:refs/heads/main', ...refs);
    if (git(repo, 'rev-parse', 'refs/heads/main') !== main) throw new StackChanged('main changed during fetch');
    for (const pull of [parent, ...stack]) {
      if (git(repo, 'rev-parse', `refs/restack/${pull.number}`) !== pull.head.sha) {
        throw new StackChanged(`PR #${pull.number} changed during fetch`);
      }
    }
    if (!parent.merge_commit_sha || !ancestor(repo, parent.merge_commit_sha, main)) {
      throw new StackChanged('merged parent is not on main');
    }
    const parentBase = mergeBase(repo, parent.head.sha, `${parent.merge_commit_sha}^1`);
    if (
      !carriesChanges(repo, parentBase, parent.head.sha, parent.merge_commit_sha) ||
      !carriesChanges(repo, parentBase, parent.head.sha, main)
    )
      throw new StackChanged('merged parent changes are not present on main');
    if (stack[0].base.ref === 'main' && ancestor(repo, parent.merge_commit_sha, stack[0].head.sha)) {
      return { repo, updates: refreshReconciledStack(repo, main, stack), dispose };
    }
    let originalParent = parent.head.sha;
    if (!ancestor(repo, parent.head.sha, stack[0].head.sha)) {
      const original = originalBridgeHead(repo, parent, stack[0]);
      if (!original) throw new StackChanged('merged parent is not an ancestor of the child');
      originalParent = original;
    }
    const next = new Map<string, string>();
    const updates: Update[] = [];
    for (const [index, pull] of stack.entries()) {
      const parentPull = index ? stack.find((entry) => entry.head.ref === pull.base.ref) : undefined;
      const target = parentPull ? next.get(parentPull.head.ref) : main;
      const previous = parentPull
        ? parentPull.head.sha
        : ancestor(repo, originalParent, main)
          ? mergeBase(repo, main, pull.head.sha)
          : originalParent;
      if (!target || !ancestor(repo, previous, pull.head.sha))
        throw new StackChanged(`PR #${pull.number} lost its base`);
      if (
        !parentPull &&
        (!ancestor(repo, originalParent, previous) || !carriesChanges(repo, originalParent, previous, main))
      )
        throw new StackChanged(`PR #${pull.number} has previously merged changes missing from main`);
      const hasMerges = Boolean(git(repo, 'rev-list', '--merges', '--max-count=1', `${previous}..${pull.head.sha}`));
      try {
        if (hasMerges) {
          replayBridges(repo, previous, target, pull);
        } else {
          git(repo, 'checkout', '-q', '--detach', pull.head.sha);
          git(repo, 'rebase', '--reapply-cherry-picks', '--empty=keep', '--no-update-refs', '--onto', target, previous);
        }
      } catch (error) {
        if (git(repo, 'diff', '--name-only', '--diff-filter=U')) throw new RestackConflict(pull);
        throw error;
      }
      const head = retainHead(repo, git(repo, 'rev-parse', 'HEAD'), pull.head.sha);
      if (!ancestor(repo, target, head)) throw new Error(`PR #${pull.number} did not retain its new base`);
      if (!ancestor(repo, pull.head.sha, head)) throw new Error(`PR #${pull.number} did not retain its previous head`);
      next.set(pull.head.ref, head);
      updates.push({ pull, next: head });
    }
    return { repo, updates, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function pushStack(repo: string, remote: string, updates: Update[]) {
  const refs = updates.map(({ pull }) => `refs/heads/${pull.head.ref}`);
  for (const ref of refs) git(repo, 'check-ref-format', ref);
  git(
    repo,
    'push',
    '--atomic',
    ...updates.map(({ pull }, index) => `--force-with-lease=${refs[index]}:${pull.head.sha}`),
    '--',
    remote,
    ...updates.map(({ next }, index) => `${next}:${refs[index]}`),
  );
}

export function sameMain(remote: string, main: string, repo: string) {
  return git(repo, 'ls-remote', '--refs', '--', remote, 'refs/heads/main').split(/\s+/)[0] === main;
}

export function finalContains(repo: string, remote: string, number: number, head: string, expected: string) {
  if (!Number.isSafeInteger(number) || number < 1 || !/^[a-f0-9]{40}$/.test(head) || !/^[a-f0-9]{40}$/.test(expected))
    return false;
  const ref = `refs/restack-final/${number}`;
  git(repo, 'fetch', '-q', '--no-tags', '--', remote, `+refs/pull/${number}/head:${ref}`);
  if (git(repo, 'rev-parse', ref) !== head) return false;
  const object = spawnSync('git', ['-C', repo, 'cat-file', '--batch-check=%(objecttype)'], {
    env,
    input: `${expected}\n`,
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (object.status !== 0 || object.error) throw new Error('could not inspect expected restack commit');
  if (object.stdout.trim() === `${expected} missing`) {
    if (git(repo, 'rev-parse', '--is-shallow-repository') !== 'false')
      throw new Error('cannot exclude ancestry in a shallow repository');
    return false;
  }
  if (object.stdout.trim() !== 'commit') throw new Error('expected restack object is not a commit');
  return ancestor(repo, expected, head);
}
