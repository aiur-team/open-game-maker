import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { Github } from '../executor/core-batch-github.ts';
import { restackApi } from '../executor/restack-discovery.ts';
import { reconcileStacks } from '../executor/restack.ts';

const repo = 'fixture/core';
function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=f@example.invalid', ...args], {
    encoding: 'utf8',
  }).trim();
}

function setup(closed, mismatch = false) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-recovery-test-'));
  const tree = join(temp, 'tree');
  const remote = join(temp, 'remote.git');
  const state = join(temp, 'state');
  for (const dir of [tree, remote, state]) mkdirSync(dir);
  git(tree, 'init', '-q', '--initial-branch=main');
  git(remote, 'init', '-q', '--bare', '--initial-branch=main');
  const commit = (file) => {
    writeFileSync(join(tree, file), file);
    git(tree, 'add', file);
    git(tree, 'commit', '-qm', file);
    return git(tree, 'rev-parse', 'HEAD');
  };
  const old = commit('old');
  const nextRoot = commit('root');
  const nextChild = commit('child');
  git(
    tree,
    'push',
    '-q',
    remote,
    `${old}:refs/heads/main`,
    `${nextRoot}:refs/heads/root`,
    `${nextChild}:refs/heads/child`,
  );
  const pull = (number, ref, head, base, baseSha) => ({
    number,
    state: 'open',
    draft: false,
    labels: [],
    body: '',
    head: { ref, sha: head, repo: { full_name: repo } },
    base: { ref: base, sha: baseSha, repo: { full_name: repo } },
  });
  const root = pull(2, 'root', old, 'main', old);
  const child = pull(3, 'child', old, 'root', old);
  const currentRoot = pull(2, 'root', nextRoot, 'main', old);
  const currentChild = pull(3, 'child', nextChild, closed === 2 ? 'main' : 'root', closed === 2 ? old : nextRoot);
  const final = { ...(closed === 2 ? currentRoot : currentChild), state: 'closed', merged: closed === 2 };
  if (mismatch) final.head.sha = old;
  const open = closed === 0 ? [currentRoot, currentChild] : closed === 2 ? [currentChild] : [currentRoot];
  const ref = closed === 2 ? 'root' : 'child';
  if (closed) git(remote, 'update-ref', '-d', `refs/heads/${ref}`);
  const origin = { id: 'event', previousRefName: 'parent', currentRefName: 'main', createdAt: '2026-12-15T00:01:00Z' };
  const intent = {
    root: 2,
    origin,
    main: old,
    repo: join(state, 'restack-saved'),
    retryAt: 0,
    attempts: 0,
    updates: [
      { pull: root, next: nextRoot },
      { pull: child, next: nextChild },
    ],
  };
  const receipt = {
    processed: [],
    notified: [],
    pending: { 2: origin },
    parents: { event: { number: 1 } },
    intents: [intent],
  };
  writeFileSync(join(state, 'restack-receipts.json'), JSON.stringify(receipt));
  const api = {
    repo,
    ready: () => true,
    origins: () => new Map([[2, origin]]),
    merged: () => [],
    pull: (number) => structuredClone(number === closed ? final : open.find((entry) => entry.number === number)),
    note: () => {
      throw new Error('unexpected comment');
    },
  };
  return { temp, tree, remote, state, old, nextRoot, nextChild, open, api, root, child, origin, final };
}

for (const closed of [2, 3]) {
  test(`a deleted branch for closed PR #${closed} settles the completed intent`, () => {
    const f = setup(closed);
    try {
      const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
      const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
      assert.deepEqual(receipt.intents, []);
      assert.deepEqual(receipt.processed, ['event']);
      assert.equal(receipt.parents.event, undefined);
      if (closed === 2) {
        assert.equal(receipt.seenNonMain[3], 'root');
        assert.ok(result.held.has(3)); // Its separate retarget event is not visible yet.
      } else {
        assert.equal(result.held.has(2), false);
      }
      assert.equal(
        git(f.remote, 'rev-parse', `refs/heads/${closed === 2 ? 'child' : 'root'}`),
        closed === 2 ? f.nextChild : f.nextRoot,
      );
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}

test('a closed PR with a different final head keeps every survivor held', () => {
  const f = setup(2, true);
  try {
    const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
    const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
    assert.equal(receipt.intents.length, 1);
    assert.deepEqual(receipt.processed, []);
    assert.ok(result.held.has(2) && result.held.has(3));
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});

for (const related of [true, false]) {
  test(`a closed advanced parent ${related ? 'containing' : 'unrelated to'} the update ${related ? 'settles' : 'holds'} the intent`, () => {
    const f = setup(2);
    try {
      git(f.tree, 'checkout', '-qb', 'final-head', related ? f.nextRoot : f.old);
      writeFileSync(join(f.tree, 'worker'), 'worker change');
      git(f.tree, 'add', 'worker');
      git(f.tree, 'commit', '-qm', 'worker change');
      f.final.head.sha = git(f.tree, 'rev-parse', 'HEAD');
      git(f.tree, 'push', '-q', f.remote, `${f.final.head.sha}:refs/pull/2/head`);
      const scratch = join(f.state, 'restack-saved');
      mkdirSync(scratch);
      git(scratch, 'init', '-q');
      const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
      const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
      assert.equal(receipt.intents.length, related ? 0 : 1);
      assert.equal(receipt.processed.includes('event'), related);
      assert.ok(result.held.has(3));
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.nextChild);
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}

test('a deleted branch closes an unpushed attempt and the remaining PR is reconsidered', () => {
  const f = setup(3);
  try {
    f.final.head.sha = f.old;
    f.open[0].head.sha = f.old;
    git(f.remote, 'update-ref', 'refs/heads/root', f.old);
    const saved = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
    saved.parents = {};
    writeFileSync(join(f.state, 'restack-receipts.json'), JSON.stringify(saved));
    const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
    const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
    assert.deepEqual(receipt.intents, []);
    assert.deepEqual(receipt.processed, []);
    assert.ok(receipt.unresolved.event);
    assert.ok(result.held.has(2));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/root'), f.old);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});

for (const related of [true, false]) {
  test(`an ${related ? 'advanced' : 'unrelated'} surviving head ${related ? 'settles' : 'holds'} the intent`, () => {
    const f = setup(2);
    try {
      git(f.tree, 'checkout', '-qb', 'worker-head', related ? f.nextChild : f.old);
      writeFileSync(join(f.tree, 'worker'), 'worker change');
      git(f.tree, 'add', 'worker');
      git(f.tree, 'commit', '-qm', 'worker change');
      const head = git(f.tree, 'rev-parse', 'HEAD');
      git(f.tree, 'push', '-q', '--force', f.remote, `${head}:refs/heads/child`, `${head}:refs/pull/3/head`);
      f.open[0].head.sha = head;
      const scratch = join(f.state, 'restack-saved');
      mkdirSync(scratch);
      git(scratch, 'init', '-q');
      const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
      const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
      assert.equal(receipt.intents.length, related ? 0 : 1);
      assert.equal(receipt.processed.includes('event'), related);
      assert.ok(result.held.has(3));
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), head);
      assert.equal(git(f.remote, 'show', `${head}:worker`), 'worker change');
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}

test('a changed base after a successful push completes the intent and revisits the new event', () => {
  const f = setup(0);
  try {
    f.open[1].base.ref = 'main';
    f.open[1].base.sha = f.old;
    const event = {
      id: 'child-event',
      previousRefName: 'root',
      currentRefName: 'main',
      createdAt: '2026-12-15T00:02:00Z',
    };
    f.api.origins = () =>
      new Map([
        [2, f.origin],
        [3, event],
      ]);
    const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
    const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
    assert.deepEqual(receipt.intents, []);
    assert.ok(receipt.processed.includes('event'));
    assert.equal(receipt.pending[3].id, 'child-event');
    assert.equal(result.held.has(2), false);
    assert.ok(result.held.has(3));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.nextChild);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});

test('a later prior attempt is found when earlier losing commits are absent', () => {
  const f = setup(2);
  try {
    const makeCommit = (branch, base) => {
      git(f.tree, 'checkout', '-qb', branch, base);
      writeFileSync(join(f.tree, branch), branch);
      git(f.tree, 'add', branch);
      git(f.tree, 'commit', '-qm', branch);
      return git(f.tree, 'rev-parse', 'HEAD');
    };
    const loserA = makeCommit('loser-a', f.old);
    const loserB = makeCommit('loser-b', f.old);
    const final = makeCommit('advanced', f.nextRoot);
    f.final.head.sha = final;
    git(f.tree, 'push', '-q', f.remote, `${final}:refs/pull/2/head`);
    const scratch = join(f.state, 'restack-saved');
    mkdirSync(scratch);
    git(scratch, 'init', '-q');
    const path = join(f.state, 'restack-receipts.json');
    const receipt = JSON.parse(readFileSync(path, 'utf8'));
    const intent = receipt.intents[0];
    const winner = structuredClone(intent);
    const loser = structuredClone(intent);
    winner.repo = join(f.state, 'restack-winner');
    loser.repo = join(f.state, 'restack-loser');
    intent.updates[0].next = loserA;
    loser.updates[0].next = loserB;
    intent.prior = [loser, winner];
    writeFileSync(path, JSON.stringify(receipt));
    const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
    const finalReceipt = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(finalReceipt.intents, []);
    assert.ok(finalReceipt.processed.includes('event'));
    assert.ok(result.held.has(3));
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});

for (const status of ['hold-for-look', 'agent:paused', 'unavailable', 'pull-request']) {
  test(`an owning issue with ${status} prevents rewriting its stack`, () => {
    const f = setup(3);
    try {
      git(f.remote, 'update-ref', 'refs/heads/root', f.old);
      git(f.remote, 'update-ref', 'refs/heads/child', f.old);
      f.open.splice(0, f.open.length, f.root, f.child);
      f.root.body = 'Refs #101\n';
      f.child.body = 'Refs #102\n';
      f.api.merged = () => [
        {
          ...f.root,
          number: 1,
          state: 'closed',
          merged_at: '2026-12-15T00:00:00Z',
          merge_commit_sha: f.old,
          head: { ...f.root.head, ref: 'parent' },
        },
      ];
      const github = new Github(repo);
      github.api = (path) => {
        if (path === 'issues/101') return { labels: [] };
        if (path === 'issues/102' && status === 'unavailable') throw new Error('offline');
        if (path === 'issues/102' && status === 'pull-request') return { labels: [], pull_request: {} };
        if (path === 'issues/102') return { labels: [{ name: status }] };
        throw new Error('unexpected request');
      };
      f.api.ready = restackApi(github).ready;
      writeFileSync(join(f.state, 'restack-receipts.json'), JSON.stringify({}));
      const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
      assert.ok(result.held.has(2) && result.held.has(3));
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/root'), f.old);
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.old);
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}

for (const status of [
  'draft',
  'hold-for-look',
  'hold:review',
  'agent:paused',
  'agent:parked',
  'agent:rework',
  'pc:paused',
  'pc:parked',
  'pc:rework',
]) {
  test(`a ${status} descendant defers the whole stack`, () => {
    const f = setup(3);
    try {
      git(f.remote, 'update-ref', 'refs/heads/root', f.old);
      git(f.remote, 'update-ref', 'refs/heads/child', f.old);
      f.open.splice(0, f.open.length, f.root, f.child);
      if (status === 'draft') f.child.draft = true;
      else f.child.labels = [{ name: status }];
      f.api.merged = () => [
        {
          ...f.root,
          number: 1,
          state: 'closed',
          merged_at: '2026-12-15T00:00:00Z',
          merge_commit_sha: f.old,
          head: { ...f.root.head, ref: 'parent' },
        },
      ];
      writeFileSync(join(f.state, 'restack-receipts.json'), JSON.stringify({}));
      const result = reconcileStacks({ open: f.open, main: f.old, remote: f.remote, state: f.state, api: f.api });
      assert.ok(result.held.has(2) && result.held.has(3));
      assert.equal(result.changed, false);
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/root'), f.old);
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.old);
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}
