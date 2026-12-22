import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';

import { prepareStack, RestackConflict, StackChanged } from '../executor/restack-git.ts';

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', ...args], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function treeCommit(repo, parents, message) {
  git(repo, 'add', '--all');
  const tree = git(repo, 'write-tree');
  const sha = git(repo, 'commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message);
  git(repo, 'reset', '-q', '--hard', sha);
  return sha;
}

function commit(repo, file, contents, parent) {
  writeFileSync(join(repo, file), contents);
  return treeCommit(repo, parent ? [parent] : [], file);
}

function isAncestor(repo, from, to) {
  return spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', from, to], { env }).status === 0;
}

function contents(repo, head, path) {
  return execFileSync('git', ['-C', repo, 'show', `${head}:${path}`], { encoding: 'utf8', env });
}

function pull(number, branch, sha, baseRef, baseSha, merge) {
  return {
    number,
    head: { ref: branch, sha },
    base: { ref: baseRef, sha: baseSha },
    ...(merge && { merge_commit_sha: merge }),
  };
}

function fixture(
  t,
  mode = 'merge',
  { reverted = false, mergeInChild = false, alreadyBased = false, independentEdit = false } = {},
) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-restack-git-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const repo = join(temp, 'remote');
  const state = join(temp, 'state');
  mkdirSync(repo);
  mkdirSync(state);
  git(repo, 'init', '-q', '--template=', '--initial-branch=main');

  const baseContents = independentEdit ? 'keep\nremove\none\ntwo\nthree\nfour\nfive\nend\n' : 'keep\nremove\n';
  const parentContents = independentEdit ? 'keep\none\ntwo\nthree\nfour\nfive\nend\n' : 'keep\n';
  const base = commit(repo, 'parent.txt', baseContents);
  const parent = commit(repo, 'parent.txt', parentContents, base);
  const embedded = commit(repo, 'embedded.txt', 'embedded\n', parent);
  let child = commit(repo, 'child.txt', 'child\n', embedded);
  if (mergeInChild) {
    git(repo, 'checkout', '-q', '--detach', parent);
    const side = commit(repo, 'side.txt', 'side\n', parent);
    git(repo, 'checkout', '-q', '--detach', child);
    writeFileSync(join(repo, 'side.txt'), 'side\n');
    writeFileSync(join(repo, 'merge-only.txt'), 'merge resolution\n');
    child = treeCommit(repo, [child, side], 'merge with resolution');
  }
  const grandchild = commit(repo, 'grandchild.txt', 'grandchild\n', child);

  git(repo, 'checkout', '-q', '--detach', parent);
  const landed = treeCommit(repo, mode === 'merge' ? [base, parent] : [base], `land ${mode}`);
  let main = commit(repo, 'main.txt', 'unrelated\n', landed);
  if (reverted) main = commit(repo, 'parent.txt', baseContents, main);
  if (independentEdit)
    main = commit(repo, 'parent.txt', `${reverted ? baseContents : parentContents}independent\n`, main);
  git(repo, 'update-ref', 'refs/heads/main', main);

  if (alreadyBased) {
    git(repo, 'checkout', '-q', '--detach', main);
    child = commit(repo, 'child.txt', 'child\n', main);
  }
  for (const [number, sha] of [
    [1, parent],
    [2, child],
    [3, grandchild],
  ]) {
    git(repo, 'update-ref', `refs/pull/${number}/head`, sha);
  }
  return {
    repo,
    state,
    main,
    parent: pull(1, 'parent', parent, 'main', base, landed),
    child: pull(2, 'child', child, 'parent', parent),
    grandchild: pull(3, 'grandchild', grandchild, 'child', child),
    embedded,
  };
}

for (const mode of ['merge', 'squash']) {
  test(`${mode}: preserves all old heads and the resulting trees`, (t) => {
    const f = fixture(t, mode);
    const prepared = prepareStack(f.state, f.repo, f.main, f.parent, [f.child, f.grandchild]);
    t.after(prepared.dispose);
    const [child, grandchild] = prepared.updates.map(({ next }) => next);
    assert.notEqual(child, f.child.head.sha);
    assert.notEqual(grandchild, f.grandchild.head.sha);
    assert.ok(isAncestor(prepared.repo, f.child.head.sha, child));
    assert.ok(isAncestor(prepared.repo, f.grandchild.head.sha, grandchild));
    assert.ok(isAncestor(prepared.repo, f.embedded, child));
    assert.ok(isAncestor(prepared.repo, f.main, child));
    assert.ok(isAncestor(prepared.repo, child, grandchild));
    assert.equal(git(prepared.repo, 'diff', '--name-only', f.main, child), 'child.txt\nembedded.txt');
    assert.equal(git(prepared.repo, 'diff', '--name-only', child, grandchild), 'grandchild.txt');
    for (const head of [child, grandchild]) {
      assert.equal(contents(prepared.repo, head, 'parent.txt'), 'keep\n');
      assert.equal(contents(prepared.repo, head, 'main.txt'), 'unrelated\n');
      assert.equal(contents(prepared.repo, head, 'embedded.txt'), 'embedded\n');
      assert.equal(contents(prepared.repo, head, 'child.txt'), 'child\n');
    }
    assert.equal(contents(prepared.repo, grandchild, 'grandchild.txt'), 'grandchild\n');
  });

  test(`${mode}: holds a parent whose deletion was reverted on main`, (t) => {
    const f = fixture(t, mode, { reverted: true });
    assert.throws(
      () => prepareStack(f.state, f.repo, f.main, f.parent, [f.child]),
      (error) => error instanceof StackChanged && /parent/i.test(error.message),
    );
    assert.equal(git(f.repo, 'rev-parse', 'refs/pull/2/head'), f.child.head.sha);
  });

  test(`${mode}: holds when the landed tree omitted the parent deletion`, (t) => {
    const f = fixture(t, mode);
    git(f.repo, 'checkout', '-q', '--detach', f.parent.base.sha);
    const landed = treeCommit(
      f.repo,
      mode === 'merge' ? [f.parent.base.sha, f.parent.head.sha] : [f.parent.base.sha],
      'land without parent deletion',
    );
    git(f.repo, 'update-ref', 'refs/heads/main', landed);
    f.parent.merge_commit_sha = landed;
    assert.throws(
      () => prepareStack(f.state, f.repo, landed, f.parent, [f.child]),
      (error) => error instanceof StackChanged && /parent/i.test(error.message),
    );
  });

  test(`${mode}: retains an independent edit to a parent-touched file`, (t) => {
    const f = fixture(t, mode, { independentEdit: true });
    const prepared = prepareStack(f.state, f.repo, f.main, f.parent, [f.child]);
    t.after(prepared.dispose);
    assert.equal(
      git(prepared.repo, 'show', `${prepared.updates[0].next}:parent.txt`),
      git(f.repo, 'show', `${f.main}:parent.txt`),
    );
  });

  test(`${mode}: still holds a reverted deletion with an independent same-file edit`, (t) => {
    const f = fixture(t, mode, { reverted: true, independentEdit: true });
    assert.throws(
      () => prepareStack(f.state, f.repo, f.main, f.parent, [f.child]),
      (error) => error instanceof StackChanged && /parent/i.test(error.message),
    );
  });
}

for (const mergedMain of [false, true]) {
  for (const stale of [false, true]) {
    test(`a manually reconciled ${mergedMain ? 'merged-main' : 'rebased'} stack ${stale ? 'holds a stale descendant' : 'refreshes every head without changing its tree'}`, (t) => {
      const f = fixture(t, 'squash');
      git(f.repo, 'checkout', '-q', '--detach', f.grandchild.head.sha);
      const staleGreat = commit(f.repo, 'great.txt', 'great\n', f.grandchild.head.sha);
      let child;
      if (mergedMain) {
        git(f.repo, 'checkout', '-q', '--detach', f.child.head.sha);
        writeFileSync(join(f.repo, 'main.txt'), 'unrelated\n');
        child = treeCommit(f.repo, [f.child.head.sha, f.main], 'merge main manually');
        assert.ok(isAncestor(f.repo, f.parent.head.sha, child));
      } else {
        git(f.repo, 'checkout', '-q', '--detach', f.main);
        const embedded = commit(f.repo, 'embedded.txt', 'embedded\n', f.main);
        child = commit(f.repo, 'child.txt', 'child\n', embedded);
        assert.ok(!isAncestor(f.repo, f.parent.head.sha, child));
      }
      assert.ok(isAncestor(f.repo, f.parent.merge_commit_sha, child));
      const grandchild = commit(f.repo, 'grandchild.txt', 'grandchild\n', child);
      const great = stale ? staleGreat : commit(f.repo, 'great.txt', 'great\n', grandchild);
      for (const [number, sha] of [
        [2, child],
        [3, grandchild],
        [4, great],
      ]) {
        git(f.repo, 'update-ref', `refs/pull/${number}/head`, sha);
      }
      const stack = [
        pull(2, 'child', child, 'main', f.main),
        pull(3, 'grandchild', grandchild, 'child', child),
        pull(4, 'great', great, 'grandchild', grandchild),
      ];
      if (stale) {
        assert.throws(() => prepareStack(f.state, f.repo, f.main, f.parent, stack), StackChanged);
        return;
      }
      const wrongSha = [...stack.slice(0, 2), { ...stack[2], base: { ...stack[2].base, sha: f.grandchild.head.sha } }];
      assert.throws(() => prepareStack(f.state, f.repo, f.main, f.parent, wrongSha), StackChanged);
      const unknownParent = [...stack.slice(0, 2), { ...stack[2], base: { ...stack[2].base, ref: 'unknown' } }];
      assert.throws(() => prepareStack(f.state, f.repo, f.main, f.parent, unknownParent), StackChanged);

      const prepared = prepareStack(f.state, f.repo, f.main, f.parent, stack);
      t.after(prepared.dispose);
      assert.equal(prepared.updates.length, stack.length);
      let updatedBase = f.main;
      for (const { pull, next } of prepared.updates) {
        assert.notEqual(next, pull.head.sha);
        assert.ok(isAncestor(prepared.repo, pull.head.sha, next));
        assert.ok(isAncestor(prepared.repo, updatedBase, next));
        assert.equal(
          git(prepared.repo, 'rev-parse', `${next}^{tree}`),
          git(f.repo, 'rev-parse', `${pull.head.sha}^{tree}`),
        );
        updatedBase = next;
      }

      const [refreshedChild, refreshedGrandchild] = prepared.updates.map(({ next }) => next);
      git(f.repo, 'fetch', '-q', '--no-tags', '--', prepared.repo, refreshedChild, refreshedGrandchild);
      git(f.repo, 'checkout', '-q', '--detach', refreshedChild);
      const landed = treeCommit(f.repo, mergedMain ? [f.main, refreshedChild] : [f.main], 'land refreshed child');
      git(f.repo, 'update-ref', 'refs/heads/main', landed);
      git(f.repo, 'update-ref', 'refs/pull/2/head', refreshedChild);
      git(f.repo, 'update-ref', 'refs/pull/3/head', refreshedGrandchild);
      const parent = pull(2, 'child', refreshedChild, 'main', f.main, landed);
      const next = prepareStack(f.state, f.repo, landed, parent, [
        pull(3, 'grandchild', refreshedGrandchild, 'main', landed),
      ]);
      t.after(next.dispose);
      assert.equal(git(next.repo, 'diff', '--name-only', landed, next.updates[0].next), 'grandchild.txt');
    });
  }
}

for (const changedFile of ['later.txt', 'child.txt', 'grandchild.txt']) {
  test(`refresh compares a manually reconciled stack against newer main changing ${changedFile}`, (t) => {
    const f = fixture(t, 'merge', { alreadyBased: true });
    git(f.repo, 'checkout', '-q', '--detach', f.child.head.sha);
    const grandchild = commit(f.repo, 'grandchild.txt', 'grandchild\n', f.child.head.sha);
    git(f.repo, 'update-ref', 'refs/pull/3/head', grandchild);
    git(f.repo, 'checkout', '-q', '--detach', f.main);
    const main = commit(f.repo, changedFile, 'new main\n', f.main);
    git(f.repo, 'update-ref', 'refs/heads/main', main);
    const stack = [
      pull(2, 'child', f.child.head.sha, 'main', main),
      pull(3, 'grandchild', grandchild, 'child', f.child.head.sha),
    ];
    if (changedFile !== 'later.txt') {
      assert.throws(
        () => prepareStack(f.state, f.repo, main, f.parent, stack),
        (error) => error instanceof RestackConflict && error.pull.number === (changedFile === 'child.txt' ? 2 : 3),
      );
      return;
    }

    const prepared = prepareStack(f.state, f.repo, main, f.parent, stack);
    t.after(prepared.dispose);
    const [child, nextGrandchild] = prepared.updates.map(({ next }) => next);
    assert.ok(isAncestor(prepared.repo, main, child));
    assert.ok(isAncestor(prepared.repo, child, nextGrandchild));
    assert.equal(contents(prepared.repo, child, 'later.txt'), 'new main\n');
    assert.equal(git(prepared.repo, 'diff', '--name-only', main, child), 'child.txt');
    assert.equal(git(prepared.repo, 'diff', '--name-only', child, nextGrandchild), 'grandchild.txt');
  });
}

test('holds a child containing a merge with merge-only resolution content', (t) => {
  const f = fixture(t, 'merge', { mergeInChild: true });
  assert.throws(
    () => prepareStack(f.state, f.repo, f.main, f.parent, [f.child]),
    (error) => error instanceof RestackConflict && error.pull.number === f.child.number,
  );
  assert.equal(git(f.repo, 'show', `${f.child.head.sha}:merge-only.txt`), 'merge resolution');
});

test('a no-op rebase still produces a new head retaining the old head', (t) => {
  const f = fixture(t, 'merge', { alreadyBased: true });
  const prepared = prepareStack(f.state, f.repo, f.main, f.parent, [f.child]);
  t.after(prepared.dispose);
  const [{ next }] = prepared.updates;
  assert.notEqual(next, f.child.head.sha);
  assert.ok(isAncestor(prepared.repo, f.child.head.sha, next));
  const [, rebased, original] = git(prepared.repo, 'rev-list', '--parents', '-n', '1', next).split(' ');
  assert.ok(rebased);
  assert.equal(original, f.child.head.sha);
  assert.equal(git(prepared.repo, 'rev-parse', `${next}^{tree}`), git(prepared.repo, 'rev-parse', `${rebased}^{tree}`));
  assert.equal(
    git(prepared.repo, 'rev-parse', `${next}^{tree}`),
    git(f.repo, 'rev-parse', `${f.child.head.sha}^{tree}`),
  );
});

test('holds when main previously included and then reverted child commits', (t) => {
  const f = fixture(t);
  git(f.repo, 'checkout', '-q', '--detach', f.main);
  writeFileSync(join(f.repo, 'embedded.txt'), 'embedded\n');
  writeFileSync(join(f.repo, 'child.txt'), 'child\n');
  const landed = treeCommit(f.repo, [f.main, f.child.head.sha], 'land child');
  rmSync(join(f.repo, 'embedded.txt'));
  rmSync(join(f.repo, 'child.txt'));
  const reverted = treeCommit(f.repo, [landed], 'revert child');
  git(f.repo, 'update-ref', 'refs/heads/main', reverted);
  assert.throws(
    () => prepareStack(f.state, f.repo, reverted, f.parent, [f.child]),
    (error) => error instanceof StackChanged && /changes/i.test(error.message),
  );
});

for (const mergeMode of ['merge', 'squash']) {
  test(`restacks both descendants, then restacks the last after a ${mergeMode} of its parent`, (t) => {
    const f = fixture(t, 'squash');
    const first = prepareStack(f.state, f.repo, f.main, f.parent, [f.child, f.grandchild]);
    t.after(first.dispose);
    const [updatedChild, updatedGrandchild] = first.updates.map(({ next }) => next);
    git(
      f.repo,
      'fetch',
      '-q',
      '--no-tags',
      '--',
      first.repo,
      `${updatedChild}:refs/heads/updated-child`,
      `${updatedGrandchild}:refs/heads/updated-grandchild`,
    );
    git(f.repo, 'checkout', '-q', '--detach', updatedChild);
    const landed = treeCommit(f.repo, mergeMode === 'merge' ? [f.main, updatedChild] : [f.main], 'land updated child');
    git(f.repo, 'update-ref', 'refs/heads/main', landed);
    git(f.repo, 'update-ref', 'refs/pull/2/head', updatedChild);
    git(f.repo, 'update-ref', 'refs/pull/3/head', updatedGrandchild);
    const parent = pull(2, 'child', updatedChild, 'main', f.main, landed);
    const child = pull(3, 'grandchild', updatedGrandchild, 'main', landed);
    const next = prepareStack(f.state, f.repo, landed, parent, [child]);
    t.after(next.dispose);
    const refreshed = next.updates[0].next;
    assert.ok(isAncestor(next.repo, landed, refreshed));
    assert.ok(isAncestor(next.repo, updatedGrandchild, refreshed));
    assert.ok(isAncestor(next.repo, f.grandchild.head.sha, refreshed));
    assert.ok(isAncestor(next.repo, f.embedded, refreshed));
    assert.equal(git(next.repo, 'diff', '--name-only', landed, refreshed), 'grandchild.txt');
  });

  for (const alreadyBased of [false, true]) {
    test(`a concurrent descendant can restack after a ${mergeMode} of a ${alreadyBased ? 'no-op' : 'rebased'} bridge`, (t) => {
      const f = fixture(t, alreadyBased ? 'merge' : 'squash', { alreadyBased });
      if (alreadyBased) {
        git(f.repo, 'checkout', '-q', '--detach', f.child.head.sha);
        const grandchild = commit(f.repo, 'grandchild.txt', 'grandchild\n', f.child.head.sha);
        git(f.repo, 'update-ref', 'refs/pull/3/head', grandchild);
        f.grandchild = pull(3, 'grandchild', grandchild, 'child', f.child.head.sha);
      }
      const first = prepareStack(f.state, f.repo, f.main, f.parent, [f.child]);
      t.after(first.dispose);
      const updated = first.updates[0].next;
      git(f.repo, 'fetch', '-q', '--no-tags', '--', first.repo, `${updated}:refs/heads/updated-child`);
      git(f.repo, 'checkout', '-q', '--detach', updated);
      const landed = treeCommit(f.repo, mergeMode === 'merge' ? [f.main, updated] : [f.main], 'land updated child');
      git(f.repo, 'update-ref', 'refs/heads/main', landed);
      git(f.repo, 'update-ref', 'refs/pull/2/head', updated);
      const parent = pull(2, 'child', updated, 'main', f.main, landed);
      const next = prepareStack(f.state, f.repo, landed, parent, [f.grandchild]);
      t.after(next.dispose);
      const refreshed = next.updates[0].next;
      assert.ok(isAncestor(next.repo, landed, refreshed));
      assert.ok(isAncestor(next.repo, f.grandchild.head.sha, refreshed));
      assert.equal(git(next.repo, 'diff', '--name-only', landed, refreshed), 'grandchild.txt');
    });
  }
}

for (const forgedMerge of [false, true]) {
  test(`a bridge followed by ${forgedMerge ? 'an unproven merge is held' : 'another commit is replayed'}`, (t) => {
    const f = fixture(t, 'squash');
    const first = prepareStack(f.state, f.repo, f.main, f.parent, [f.child, f.grandchild]);
    t.after(first.dispose);
    const [updatedChild, updatedGrandchild] = first.updates.map(({ next }) => next);
    git(
      f.repo,
      'fetch',
      '-q',
      '--no-tags',
      '--',
      first.repo,
      `${updatedChild}:refs/heads/updated-child`,
      `${updatedGrandchild}:refs/heads/updated-grandchild`,
    );
    git(f.repo, 'checkout', '-q', '--detach', updatedGrandchild);
    const extra = commit(f.repo, 'extra.txt', 'extra\n', updatedGrandchild);
    let head = extra;
    if (forgedMerge) {
      git(f.repo, 'checkout', '-q', '--detach', updatedGrandchild);
      const side = commit(f.repo, 'side.txt', 'side\n', updatedGrandchild);
      git(f.repo, 'checkout', '-q', '--detach', extra);
      writeFileSync(join(f.repo, 'side.txt'), 'side\n');
      writeFileSync(join(f.repo, 'merge-only.txt'), 'merge resolution\n');
      head = treeCommit(f.repo, [extra, side], 'OGM: preserve restack ancestry');
    }
    git(f.repo, 'checkout', '-q', '--detach', updatedChild);
    const landed = treeCommit(f.repo, [f.main], 'squash updated child');
    git(f.repo, 'update-ref', 'refs/heads/main', landed);
    git(f.repo, 'update-ref', 'refs/pull/2/head', updatedChild);
    git(f.repo, 'update-ref', 'refs/pull/3/head', head);
    const parent = pull(2, 'child', updatedChild, 'main', f.main, landed);
    const child = pull(3, 'grandchild', head, 'main', landed);
    if (forgedMerge) {
      assert.throws(() => prepareStack(f.state, f.repo, landed, parent, [child]), RestackConflict);
      assert.equal(git(f.repo, 'show', `${head}:merge-only.txt`), 'merge resolution');
    } else {
      const next = prepareStack(f.state, f.repo, landed, parent, [child]);
      t.after(next.dispose);
      assert.ok(isAncestor(next.repo, head, next.updates[0].next));
      assert.equal(git(next.repo, 'diff', '--name-only', landed, next.updates[0].next), 'extra.txt\ngrandchild.txt');
    }
  });
}

test('holds a fake bridge that does not carry the original parent changes', (t) => {
  const f = fixture(t);
  git(f.repo, 'checkout', '-q', '--detach', f.main);
  const unrelated = commit(f.repo, 'unrelated.txt', 'unrelated\n', f.main);
  const bridge = treeCommit(f.repo, [unrelated, f.child.head.sha], 'OGM: preserve restack ancestry');
  const landed = treeCommit(f.repo, [f.main, bridge], 'land fake bridge');
  git(f.repo, 'update-ref', 'refs/heads/main', landed);
  git(f.repo, 'update-ref', 'refs/pull/2/head', bridge);
  const parent = pull(2, 'child', bridge, 'main', f.main, landed);
  assert.throws(
    () => prepareStack(f.state, f.repo, landed, parent, [f.grandchild]),
    (error) => error instanceof StackChanged && /ancestor/i.test(error.message),
  );
});
