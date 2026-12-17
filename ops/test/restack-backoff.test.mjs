import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { writeGitShim } from './fixtures/restack-git-shim.mjs';

const shim = mkdtempSync(join(tmpdir(), 'ogm-backoff-shim-'));
const countFile = join(shim, 'fetch-count');
const failPush = join(shim, 'fail-push');
const priorWins = join(shim, 'prior-wins');
const gitDate = join(shim, 'git-date');
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
const oldPath = process.env.PATH;
writeFileSync(
  join(shim, 'git.cjs'),
  `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const file = ${JSON.stringify(countFile)};
if (process.argv.includes('push') && process.argv.includes('--atomic') && fs.existsSync(${JSON.stringify(failPush)})) process.exit(1);
if (process.argv.includes('push') && process.argv.includes('--atomic') && fs.existsSync(${JSON.stringify(priorWins)})) {
  const config = JSON.parse(fs.readFileSync(${JSON.stringify(priorWins)}));
  fs.unlinkSync(${JSON.stringify(priorWins)});
  const updates = config.prior.updates.map(({ pull, next }) => 'update refs/heads/' + pull.head.ref + ' ' + next + ' ' + pull.head.sha);
  const input = ['start', ...updates, 'prepare', 'commit', ''].join('\\n');
  const result = spawnSync(${JSON.stringify(realGit)}, ['-C', config.remote, 'update-ref', '--stdin'], { input, stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.status !== 0) process.exit(2);
}
if (process.argv.includes('fetch')) {
  const count = fs.existsSync(file) ? Number(fs.readFileSync(file)) : 0;
  fs.writeFileSync(file, String(count + 1));
}
const result = spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(result.status ?? 1);
`,
  { mode: 0o755 },
);
writeGitShim(shim, realGit, true, gitDate);
process.env.PATH = `${shim}:${oldPath}`;
const { reconcileStacks } = await import('../executor/restack.ts');
process.env.PATH = oldPath;
after(() => rmSync(shim, { recursive: true, force: true }));

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=f@example.invalid', ...args], {
    encoding: 'utf8',
  }).trim();
}
function commit(dir, file, contents) {
  writeFileSync(join(dir, file), contents);
  git(dir, 'add', file);
  git(dir, 'commit', '-qm', file);
  return git(dir, 'rev-parse', 'HEAD');
}
function fixture(conflict = true) {
  const temp = mkdtempSync(join(tmpdir(), 'ogm-backoff-'));
  const tree = join(temp, 'tree'),
    remote = join(temp, 'remote.git'),
    state = join(temp, 'state');
  for (const dir of [tree, remote, state]) mkdirSync(dir);
  git(tree, 'init', '-q', '--initial-branch=main');
  git(remote, 'init', '-q', '--bare', '--initial-branch=main');
  const base = commit(tree, 'shared', 'base\n');
  git(tree, 'checkout', '-qb', 'parent');
  const parent = commit(tree, 'parent', 'parent\n');
  git(tree, 'checkout', '-qb', 'child');
  const child = commit(tree, conflict ? 'shared' : 'child', 'child\n');
  git(tree, 'checkout', '-qb', 'grandchild');
  const grandchild = commit(tree, 'grandchild', 'grandchild\n');
  git(tree, 'checkout', '-q', 'main');
  git(tree, 'merge', '--no-ff', '-qm', 'merge parent', 'parent');
  const merge = git(tree, 'rev-parse', 'HEAD');
  const main = conflict ? commit(tree, 'shared', 'main\n') : merge;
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
  const repo = 'fixture/core';
  const pull = (number, ref, sha, baseRef, baseSha) => ({
    number,
    state: 'open',
    draft: false,
    labels: [],
    body: '',
    head: { ref, sha, repo: { full_name: repo } },
    base: { ref: baseRef, sha: baseSha, repo: { full_name: repo } },
  });
  const open = [pull(2, 'child', child, 'main', main), pull(3, 'grandchild', grandchild, 'child', child)];
  const merged = {
    ...pull(1, 'parent', parent, 'main', base),
    state: 'closed',
    merged_at: '2026-12-15T00:00:00Z',
    merge_commit_sha: merge,
  };
  const notes = [];
  const closed = [];
  const api = {
    repo,
    ready: () => true,
    origins: () =>
      new Map([
        [2, { id: 'event', previousRefName: 'parent', currentRefName: 'main', createdAt: '2026-12-15T00:01:00Z' }],
      ]),
    merged: () => [merged],
    pull: (number) =>
      structuredClone(open.find((entry) => entry.number === number) ?? closed.find((entry) => entry.number === number)),
    note: (...args) => notes.push(args),
  };
  return { temp, tree, remote, state, main, open, closed, api, notes };
}
function count() {
  return Number(readFileSync(countFile, 'utf8'));
}
function run(f) {
  return reconcileStacks({ open: f.open, main: f.main, remote: f.remote, state: f.state, api: f.api });
}

test('unchanged conflicts back off, and new main or descendant heads retry immediately', () => {
  const f = fixture();
  const originalNow = Date.now;
  let now = 1_000_000;
  try {
    Date.now = () => now;
    assert.ok(run(f).held.has(2));
    assert.equal(count(), 1);
    assert.ok(run(f).held.has(3));
    assert.equal(count(), 1);
    f.main = commit(f.tree, 'later', 'later\n');
    git(f.tree, 'push', '-q', f.remote, 'main');
    f.open[0].base.sha = f.main;
    assert.ok(run(f).held.has(2));
    assert.equal(count(), 2);
    git(f.tree, 'checkout', '-q', 'grandchild');
    const next = commit(f.tree, 'new-descendant', 'new\n');
    git(f.tree, 'push', '-q', f.remote, `${next}:refs/heads/grandchild`, `${next}:refs/pull/3/head`);
    f.open[1].head.sha = next;
    assert.ok(run(f).held.has(2));
    assert.equal(count(), 3);
    now += 16 * 60_000;
    run(f);
    assert.equal(count(), 4);
    now += 16 * 60_000;
    run(f);
    assert.equal(count(), 4);
    now += 15 * 60_000;
    run(f);
    assert.equal(count(), 5);
    assert.equal(f.notes.length, 1);
  } finally {
    Date.now = originalNow;
    rmSync(f.temp, { recursive: true, force: true });
  }
});

test('repeated main advances retain prior outcomes but remove old scratch repositories', () => {
  const f = fixture(false);
  const originalNow = Date.now;
  let now = 1_000_000;
  try {
    Date.now = () => now;
    writeFileSync(failPush, 'fail');
    assert.ok(run(f).held.has(2));
    for (let index = 0; index < 3; index++) {
      f.main = commit(f.tree, `main-${index}`, `main-${index}`);
      git(f.tree, 'push', '-q', f.remote, 'main');
      f.open[0].base.sha = f.main;
      now += 7 * 60 * 60_000;
      assert.ok(run(f).held.has(2));
      const intent = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
      assert.equal(intent.prior.length, index + 1);
      assert.ok(intent.prior.every((attempt) => !existsSync(attempt.repo)));
      assert.ok(existsSync(intent.repo));
    }
    const intent = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
    mkdirSync(intent.prior[0].repo);
    run(f);
    assert.equal(existsSync(intent.prior[0].repo), false);
  } finally {
    Date.now = originalNow;
    rmSync(failPush, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});

test('a retry conflicting with newer main leaves the reconciled stack untouched and reports once', () => {
  const f = fixture(false);
  const originalNow = Date.now;
  let now = 1_000_000;
  try {
    Date.now = () => now;
    git(f.tree, 'checkout', '-q', 'child');
    git(f.tree, 'merge', '--no-ff', '-qm', 'reconcile child with main', 'main');
    const child = git(f.tree, 'rev-parse', 'HEAD');
    git(f.tree, 'checkout', '-q', 'grandchild');
    git(f.tree, 'merge', '--no-ff', '-qm', 'reconcile grandchild with child', 'child');
    const grandchild = git(f.tree, 'rev-parse', 'HEAD');
    git(
      f.tree,
      'push',
      '-q',
      f.remote,
      'child',
      'grandchild',
      `${child}:refs/pull/2/head`,
      `${grandchild}:refs/pull/3/head`,
    );
    f.open[0].head.sha = child;
    f.open[1].head.sha = grandchild;
    f.open[1].base.sha = child;

    writeFileSync(failPush, 'fail');
    assert.equal(run(f).changed, false);
    assert.equal(f.notes.length, 0);
    const pending = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents;
    assert.equal(pending[0]?.main, f.main);
    rmSync(failPush);
    git(f.tree, 'checkout', '-q', 'main');
    f.main = commit(f.tree, 'child', 'conflicting main change\n');
    git(f.tree, 'push', '-q', f.remote, 'main');
    f.open[0].base.sha = f.main;
    now += 16 * 60_000;
    assert.deepEqual(run(f), { changed: false, held: new Set([2, 3]) });
    assert.equal(f.notes[0]?.[0].number, 2);
    assert.match(f.notes[0][1], /rebase conflict/);

    now += 7 * 60 * 60_000;
    assert.equal(run(f).changed, false);
    assert.equal(f.notes.length, 1);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), child);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/grandchild'), grandchild);
  } finally {
    Date.now = originalNow;
    rmSync(failPush, { force: true });
    rmSync(f.temp, { recursive: true, force: true });
  }
});

for (const winner of ['survivor', 'prior']) {
  test(`a ${winner} push wins safely after a descendant closes with its old branch`, () => {
    const f = fixture(false);
    const originalNow = Date.now;
    let now = 1_000_000;
    try {
      Date.now = () => now;
      // Git timestamps determine the IDs of otherwise identical attempts.
      writeFileSync(gitDate, '2001-01-01T00:00:00Z\n');
      writeFileSync(failPush, 'fail');
      assert.ok(run(f).held.has(2));
      const prior = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
      for (const [index, update] of prior.updates.entries())
        git(prior.repo, 'push', '-q', f.remote, `${update.next}:refs/restack-captured/${index}`);
      f.closed.push({ ...f.open.pop(), state: 'closed', merged: false });
      rmSync(failPush);
      if (winner === 'prior') writeFileSync(priorWins, JSON.stringify({ prior, remote: f.remote }));
      now += 16 * 60_000;
      writeFileSync(gitDate, '2001-01-02T00:00:00Z\n');
      assert.equal(run(f).changed, true);
      const root = git(f.remote, 'rev-parse', 'refs/heads/child');
      const child = git(f.remote, 'rev-parse', 'refs/heads/grandchild');
      const replacement = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8')).intents[0];
      assert.notEqual(replacement.updates[0].next, prior.updates[0].next);
      assert.equal(root === prior.updates[0].next, winner === 'prior');
      assert.equal(child === prior.updates[1].next, winner === 'prior');
      assert.equal(root, winner === 'prior' ? prior.updates[0].next : replacement.updates[0].next);
      assert.equal(child, winner === 'prior' ? prior.updates[1].next : prior.updates[1].pull.head.sha);
      f.open[0].head.sha = root;
      f.closed[0].head.sha = child;
      run(f);
      const receipt = JSON.parse(readFileSync(join(f.state, 'restack-receipts.json'), 'utf8'));
      assert.deepEqual(receipt.intents, []);
      assert.ok(receipt.processed.includes('event'));
      assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), root);
    } finally {
      Date.now = originalNow;
      rmSync(failPush, { force: true });
      rmSync(priorWins, { force: true });
      rmSync(gitDate, { force: true });
      rmSync(f.temp, { recursive: true, force: true });
    }
  });
}

test('an issue hold appearing during preparation prevents the push', () => {
  const f = fixture(false);
  let childChecks = 0;
  try {
    f.api.ready = (pull) => pull.number !== 3 || ++childChecks === 1;
    const before = f.open.map((pull) => pull.head.sha);
    const result = run(f);
    assert.ok(result.held.has(2) && result.held.has(3));
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/child'), before[0]);
    assert.equal(git(f.remote, 'rev-parse', 'refs/heads/grandchild'), before[1]);
  } finally {
    rmSync(f.temp, { recursive: true, force: true });
  }
});
