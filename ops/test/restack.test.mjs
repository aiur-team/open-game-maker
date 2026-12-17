import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { writeGitShim } from './fixtures/restack-git-shim.mjs';
const shim = mkdtempSync(join(tmpdir(), 'ogm-restack-git-shim-'));
const control = join(shim, 'control.json');
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
const originalPath = process.env.PATH;
writeFileSync(
  join(shim, 'git.cjs'),
  `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const atomic = process.argv.includes('push') && process.argv.includes('--atomic');
const control = ${JSON.stringify(control)};
const config = fs.existsSync(control) ? JSON.parse(fs.readFileSync(control)) : {};
let count = 0;
if (atomic && config.countFile) {
  count = fs.existsSync(config.countFile) ? Number(fs.readFileSync(config.countFile)) : 0;
  fs.writeFileSync(config.countFile, String(count + 1));
  if (config.mode === 'fail-first' && !count) process.exit(1);
  if (config.mode === 'prior-wins') {
    const updates = config.prior.updates;
    const refs = updates.map(({ pull }) => 'refs/heads/' + pull.head.ref);
    const input = ['start', ...updates.map(({ pull, next }, index) => 'update ' + refs[index] + ' ' + next + ' ' + pull.head.sha), 'prepare', 'commit', ''].join('\\n');
    const prior = spawnSync(${JSON.stringify(realGit)}, ['-C', config.remote, 'update-ref', '--stdin'], { input, stdio: ['pipe', 'inherit', 'inherit'] });
    if (prior.status !== 0) process.exit(2);
  }
}
const result = spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit' });
if (atomic && config.mode === 'lost' && result.status === 0) process.exit(1);
process.exit(result.status ?? 1);
`,
  { mode: 0o755 },
);
writeGitShim(shim, realGit);
process.env.PATH = `${shim}:${originalPath}`;
const { reconcileStacks } = await import('../executor/restack.ts');
process.env.PATH = originalPath;
after(() => rmSync(shim, { recursive: true, force: true }));
const config = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid'];
const repository = 'fixture/core';

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...config, ...args], { encoding: 'utf8' }).trim();
}

function commit(dir, file, value) {
  writeFileSync(join(dir, file), value);
  git(dir, 'add', file);
  git(dir, 'commit', '-qm', file);
  return git(dir, 'rev-parse', 'HEAD');
}

function fixture(mode = 'merge', conflict = false, retargeted = true) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-restack-test-'));
  const tree = join(temp, 'tree');
  const remote = join(temp, 'remote.git');
  const state = join(temp, 'state');
  for (const dir of [tree, remote, state]) mkdirSync(dir);
  git(tree, 'init', '-q', '--initial-branch=main');
  git(remote, 'init', '-q', '--bare', '--initial-branch=main');
  const base = commit(tree, 'shared.txt', 'start\n');
  git(tree, 'checkout', '-qb', 'parent');
  const parent = commit(tree, 'parent.txt', 'parent\n');
  git(tree, 'checkout', '-qb', 'child');
  const child = commit(tree, conflict ? 'shared.txt' : 'child.txt', 'child\n');
  git(tree, 'checkout', '-qb', 'grandchild');
  const grandchild = commit(tree, 'grandchild.txt', 'grandchild\n');
  git(tree, 'checkout', '-q', 'main');
  if (mode === 'squash') {
    git(tree, 'merge', '--squash', 'parent');
    git(tree, 'commit', '-qm', 'Squash parent');
  } else {
    git(tree, 'merge', '--no-ff', '-qm', 'Merge parent', 'parent');
  }
  if (conflict) commit(tree, 'shared.txt', 'main\n');
  const main = git(tree, 'rev-parse', 'HEAD');
  git(tree, 'push', '-q', remote, 'main', 'parent', 'child', 'grandchild');
  git(
    tree,
    'push',
    '-q',
    remote,
    `${parent}:refs/pull/1/head`,
    `${child}:refs/pull/2/head`,
    `${grandchild}:refs/pull/3/head`,
  );
  const pull = (number, branch, sha, baseRef, baseSha) => ({
    number,
    state: 'open',
    draft: false,
    labels: [],
    body: '',
    head: { ref: branch, sha, repo: { full_name: repository } },
    base: { ref: baseRef, sha: baseSha, repo: { full_name: repository } },
  });
  const open = [
    pull(2, 'child', child, retargeted ? 'main' : 'parent', retargeted ? main : parent),
    pull(3, 'grandchild', grandchild, 'child', child),
  ];
  const merged = {
    ...pull(1, 'parent', parent, 'main', base),
    state: 'closed',
    merged: true,
    merged_at: '2026-12-15T00:00:00Z',
    merge_commit_sha:
      mode === 'squash' ? git(tree, 'rev-parse', 'main~1') : git(tree, 'rev-parse', conflict ? 'main~1' : 'main'),
  };
  if (mode === 'squash' && !conflict) merged.merge_commit_sha = main;
  const notes = [];
  const api = {
    repo: repository,
    ready: () => true,
    origins: () =>
      retargeted || open[0].base.ref === 'main'
        ? new Map([
            [
              2,
              { id: 'event-2', previousRefName: 'parent', currentRefName: 'main', createdAt: '2026-12-15T00:01:00Z' },
            ],
          ])
        : new Map(),
    merged: (ref) => (ref === 'parent' ? [merged] : []),
    pull: (number) => {
      const entry = structuredClone(open.find((value) => value.number === number));
      entry.head.sha = git(remote, 'rev-parse', `refs/heads/${entry.head.ref}`);
      entry.base.sha = git(remote, 'rev-parse', `refs/heads/${entry.base.ref}`);
      api.onPull?.(number, entry);
      return entry;
    },
    note: (pull, body) => notes.push({ number: pull.number, body }),
  };
  return { temp, tree, remote, state, base, main, parent, child, grandchild, open, merged, api, notes };
}

function run(f, extra = {}) {
  return reconcileStacks({ open: f.open, main: f.main, remote: f.remote, state: f.state, api: f.api, ...extra });
}

function isAncestor(repo, from, to) {
  return spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', from, to]).status === 0;
}

for (const mode of ['merge', 'squash']) {
  test(`${mode}: restacks a nested PR and preserves each change`, () => {
    const f = fixture(mode);
    try {
      assert.equal(run(f).changed, true);
      const child = git(f.remote, 'rev-parse', 'refs/heads/child');
      const grandchild = git(f.remote, 'rev-parse', 'refs/heads/grandchild');
      assert.notEqual(child, f.child);
      assert.notEqual(grandchild, f.grandchild);
      assert.ok(isAncestor(f.remote, f.main, child));
      assert.ok(isAncestor(f.remote, child, grandchild));
      assert.equal(git(f.remote, 'diff', '--name-only', f.main, child), 'child.txt');
      assert.equal(git(f.remote, 'diff', '--name-only', child, grandchild), 'grandchild.txt');
      assert.equal(f.open[0].base.ref, 'main');
      assert.deepEqual(f.notes, []);
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}

test('a conflict leaves every branch and the PR base untouched and reports once', () => {
  const f = fixture('merge', true);
  try {
    const result = run(f);
    assert.equal(result.changed, false);
    assert.ok(result.held.has(2));
    assert.ok(result.held.has(3));
    assert.equal(run(f).changed, false);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/grandchild'), f.grandchild);
    assert.equal(f.open[0].base.ref, 'main');
    assert.equal(f.notes.length, 1);
    assert.match(f.notes[0].body, /conflict/i);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
for (const change of ['descendant', 'main', 'draft', 'held'])
  test(`a concurrent ${change} update holds the whole stack`, () => {
    const f = fixture();
    try {
      f.api.onPull = (number, entry) => {
        if (number !== 3) return;
        if (change === 'draft') return (entry.draft = true);
        if (change === 'held') return (entry.labels = [{ name: 'hold:review' }]);
        if (change === 'descendant') git(f.remote, 'update-ref', 'refs/heads/grandchild', f.child, f.grandchild);
        else {
          commit(f.tree, 'later.txt', 'new main\n');
          git(f.tree, 'push', '-q', f.remote, 'main');
        }
      };
      const result = run(f);
      assert.equal(result.changed, false);
      assert.ok(result.held.has(2));
      assert.ok(result.held.has(3));
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
      const grandchild = change === 'descendant' ? f.child : f.grandchild;
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/grandchild'), grandchild);
      assert.equal(f.notes.length, change === 'descendant' ? 1 : 0);
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
test('dry run never changes a ref, PR base, or comment', () => {
  const f = fixture();
  try {
    assert.equal(run(f, { dryRun: true }).changed, false);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
    assert.equal(f.open[0].base.ref, 'main');
    assert.deepEqual(f.notes, []);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('a dependent PR from a fork prevents rewriting the stack', () => {
  const f = fixture();
  try {
    f.open[1].head.repo = { full_name: 'another/fork' };
    const result = run(f);
    assert.equal(result.changed, false);
    assert.ok(result.held.has(2));
    assert.ok(result.held.has(3));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
    assert.equal(f.open[0].base.ref, 'main');
    assert.deepEqual(f.notes, []);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('unresolved retarget parents are held and lookups back off across passes', () => {
  const f = fixture();
  const originalNow = Date.now;
  let now = 1_000_000;
  let lookups = 0;
  try {
    Date.now = () => now;
    f.api.merged = () => {
      lookups++;
      return [];
    };
    for (let pass = 0; pass < 3; pass++) {
      const result = run(f);
      assert.ok(result.held.has(2));
      assert.ok(result.held.has(3));
    }
    assert.equal(lookups, 1);
    now += 60 * 60 * 1000;
    run(f);
    assert.equal(lookups, 2);
  } finally {
    Date.now = originalNow;
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('a previously observed event remains held while timeline visibility is delayed', () => {
  const f = fixture();
  const origins = f.api.origins;
  try {
    f.api.merged = () => [];
    assert.ok(run(f).held.has(2));
    f.api.origins = () => new Map();
    const delayed = run(f);
    assert.ok(delayed.held.has(2));
    assert.ok(delayed.held.has(3));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
    f.api.origins = origins;
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('a previously observed non-main PR is held before its retarget event appears', () => {
  const f = fixture('squash', false, false);
  try {
    const before = run(f);
    assert.equal(before.changed, false);
    assert.ok(before.held.has(2) && before.held.has(3));
    assert.equal(f.open[0].base.ref, 'parent');
    f.open[0].base.ref = 'main';
    f.open[0].base.sha = f.main;
    f.api.origins = () => new Map();
    const result = run(f);
    assert.ok(result.held.has(2));
    assert.ok(result.held.has(3));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('an older processed timeline event cannot release a newer pending event', () => {
  const f = fixture();
  try {
    const newer = { id: 'new', previousRefName: 'parent', currentRefName: 'main', createdAt: '2026-12-15T00:02:00Z' };
    const receipt = { processed: ['event-2'], notified: [], pending: { 2: newer } };
    writeFileSync(join(f.state, 'restack-receipts.json'), JSON.stringify(receipt));
    const result = run(f);
    assert.ok(result.held.has(2));
    assert.ok(result.held.has(3));
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('a PR base changed during preflight prevents rewriting the stack', () => {
  const f = fixture();
  const pull = f.api.pull;
  try {
    f.api.pull = (number) => {
      const current = pull(number);
      if (number === 2) current.base.ref = 'another-base';
      return current;
    };
    const result = run(f);
    assert.ok(result.held.has(2));
    assert.ok(result.held.has(3));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
for (const current of [false, true])
  test(`an already-reconciled root ${current ? 'pushes fresh check inputs for' : 'holds'} its descendants`, () => {
    const f = fixture('squash');
    try {
      git(f.tree, 'cherry-pick', f.child);
      const reconciled = git(f.tree, 'rev-parse', 'HEAD');
      const refs = [`${reconciled}:refs/heads/child`, `${reconciled}:refs/pull/2/head`];
      f.open[0].head.sha = reconciled;
      f.open[1].base.sha = reconciled;
      if (current) {
        git(f.tree, 'cherry-pick', f.grandchild);
        const grandchild = git(f.tree, 'rev-parse', 'HEAD');
        refs.push(`${grandchild}:refs/heads/grandchild`, `${grandchild}:refs/pull/3/head`);
        f.open[1].head.sha = grandchild;
      }
      git(f.tree, 'push', '-q', '--force', f.remote, ...refs);
      const result = run(f);
      assert.equal(result.changed, current);
      assert.deepEqual([...result.held], [2, 3]);
      const [child, grandchild] = f.open.map(({ number }) => f.api.pull(number));
      if (current) {
        assert.notEqual(child.head.sha, reconciled);
        assert.notEqual(grandchild.head.sha, f.open[1].head.sha);
        assert.equal(child.base.ref, 'main');
        assert.equal(grandchild.base.sha, child.head.sha);
        Object.assign(f.open[0], child);
        Object.assign(f.open[1], grandchild);
        assert.equal(run(f).changed, false);
        const saved = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
        assert.ok(saved.processed.includes('event-2') && !saved.parents['event-2']);
      } else {
        assert.equal(child.head.sha, reconciled);
        assert.equal(grandchild.head.sha, f.open[1].head.sha);
      }
    } finally {
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
test('a lost successful push reply is recovered without another rewrite', () => {
  const f = fixture();
  const count = join(f.temp, 'push-count');
  try {
    writeFileSync(control, JSON.stringify({ mode: 'lost', countFile: count }));
    const result = run(f);
    const child = git(f.remote, 'rev-parse', 'refs/heads/child');
    assert.notEqual(child, f.child);
    assert.equal(result.changed, true);
    assert.ok(result.held.has(2));
    assert.deepEqual(f.notes, []);
    f.api.origins = () => new Map();
    const refreshed = f.open.map((pull) => f.api.pull(pull.number));
    run(f, { open: refreshed });
    run(f, { open: refreshed });
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), child);
    assert.equal(readFileSync(count, 'utf8'), '1');
    assert.deepEqual(f.notes, []);
  } finally {
    rmSync(control, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('a failed push is retried with the exact persisted commits and original leases', () => {
  const f = fixture();
  const originalNow = Date.now;
  const count = join(f.temp, 'push-count');
  let now = 1_000_000;
  try {
    writeFileSync(control, JSON.stringify({ mode: 'fail-first', countFile: count }));
    Date.now = () => now;
    assert.ok(run(f).held.has(2));
    const saved = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
    assert.equal(saved.intents[0].updates[0].pull.head.sha, f.child);
    const planned = saved.intents[0].updates[0].next;
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), f.child);
    run(f);
    assert.equal(readFileSync(count, 'utf8'), '1');
    now += 16 * 60_000;
    assert.equal(run(f).changed, true);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), planned);
    const refreshed = f.open.map((pull) => f.api.pull(pull.number));
    assert.equal(run(f, { open: refreshed }).held.has(2), false);
    assert.equal(readFileSync(count, 'utf8'), '2');
    assert.deepEqual(f.notes, []);
  } finally {
    Date.now = originalNow;
    rmSync(control, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('a new user head retires the old intent and is not overwritten', () => {
  const f = fixture();
  const count = join(f.temp, 'push-count');
  try {
    f.open.pop();
    writeFileSync(control, JSON.stringify({ mode: 'fail-first', countFile: count }));
    assert.ok(run(f).held.has(2));
    git(f.tree, 'checkout', '-q', 'child');
    const userHead = commit(f.tree, 'user.txt', 'user change\n');
    git(f.tree, 'push', '-q', f.remote, `${userHead}:refs/heads/child`, `${userHead}:refs/pull/2/head`);
    const current = f.api.pull(2);
    f.open[0] = current;
    assert.equal(run(f).changed, true);
    const updated = git(f.remote, 'rev-parse', 'refs/heads/child');
    assert.ok(isAncestor(f.remote, f.main, updated));
    assert.equal(git(f.remote, 'show', `${updated}:user.txt`), 'user change');
    assert.equal(readFileSync(count, 'utf8'), '2');
  } finally {
    rmSync(control, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('an advanced main can prepare a new intent without forgetting an ambiguous old push', () => {
  const f = fixture();
  const count = join(f.temp, 'push-count');
  const originalNow = Date.now;
  let now = 1_000_000;
  try {
    writeFileSync(control, JSON.stringify({ mode: 'fail-first', countFile: count }));
    Date.now = () => now;
    assert.ok(run(f).held.has(2));
    const before = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
    const nextMain = commit(f.tree, 'later.txt', 'new main\n');
    git(f.tree, 'push', '-q', f.remote, 'main');
    f.main = nextMain;
    f.open[0].base.sha = nextMain;
    now += 16 * 60_000;
    assert.equal(run(f).changed, true);
    const after = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
    assert.ok(after.prior.some((attempt) => attempt.updates[0].next === before.updates[0].next));
    assert.ok(isAncestor(f.remote, nextMain, git(f.remote, 'rev-parse', 'refs/heads/child')));
    assert.equal(readFileSync(count, 'utf8'), '2');
  } finally {
    Date.now = originalNow;
    rmSync(control, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});
test('an earlier ambiguous push winning the race is recognized without a second rewrite', () => {
  const f = fixture();
  const count = join(f.temp, 'push-count');
  const originalNow = Date.now;
  let now = 1_000_000;
  try {
    writeFileSync(control, JSON.stringify({ mode: 'fail-first', countFile: count }));
    Date.now = () => now;
    assert.ok(run(f).held.has(2));
    const prior = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
    for (const [index, update] of prior.updates.entries())
      git(prior.repo, 'push', '-q', f.remote, `${update.next}:refs/restack-captured/${index}`);
    f.main = commit(f.tree, 'later.txt', 'new main\n');
    git(f.tree, 'push', '-q', f.remote, 'main');
    f.open[0].base.sha = f.main;
    writeFileSync(control, JSON.stringify({ mode: 'prior-wins', countFile: count, prior, remote: f.remote }));
    now += 16 * 60_000;
    assert.equal(run(f).changed, true);
    assert.equal(existsSync(prior.repo), false);
    const child = git(f.remote, 'rev-parse', 'refs/heads/child');
    assert.equal(child, prior.updates[0].next);
    const refreshed = f.open.map((pull) => f.api.pull(pull.number));
    assert.equal(run(f, { open: refreshed }).held.has(2), false);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), child);
    assert.equal(readFileSync(count, 'utf8'), '2');
  } finally {
    Date.now = originalNow;
    rmSync(control, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});
