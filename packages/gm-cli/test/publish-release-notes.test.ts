import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectReleaseNotes, resolveReleaseSource } from '../src/publish-release-notes.js';
import { planChangelogBackfill } from '../src/release-changelog-backfill.js';
import { stageReleaseNotes } from '../src/publish-note-stage.js';

describe('publish release notes', () => {
  it('collects classified ticket notes and falls back to merged PR titles after the released commit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ogm-release-notes-'));
    const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    run('init', '-q');
    run('config', 'user.name', 'Test');
    run('config', 'user.email', 'test@example.invalid');
    mkdirSync(join(dir, 'games', 'cellar', 'release-notes'), { recursive: true });
    writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'one');
    run('add', '.');
    run('commit', '-qm', 'Initial game');
    const base = run('rev-parse', 'HEAD');
    writeFileSync(
      join(dir, 'games', 'cellar', 'release-notes', '42.json'),
      JSON.stringify({ impact: 'major', text: 'Added survival mode', url: 'https://github.com/example/game/pull/42' }),
    );
    run('add', '.');
    run('commit', '-qm', 'feat: Add survival mode (#42)');
    const first = run('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'two');
    run('add', '.');
    run('commit', '-qm', 'fix: Stop the gate sticking (#43)');
    const head = run('rev-parse', 'HEAD');
    const git = (args: string[]) => {
      const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
      return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
    };
    expect(collectReleaseNotes({ git, base, head, repoPath: 'games/cellar' })).toMatchObject([
      { impact: 'major', kind: 'add', text: 'Added survival mode' },
      { impact: 'patch', kind: 'fix', text: 'Stop the gate sticking' },
    ]);
    expect(collectReleaseNotes({ git, base, head, repoPath: 'games/cellar', publicRepo: true })[0]).toMatchObject({
      url: 'https://github.com/example/game/pull/42',
    });
    expect(
      planChangelogBackfill({
        git,
        repoPath: 'games/cellar',
        limit: 2,
        releases: [
          { id: 'old', sha: base, sourceSha: base, tag: 'cellar/v1.0.0', kind: 'publish', backfilled: true },
          { id: 'one', sha: first, sourceSha: first, tag: 'cellar/v2.0.0', kind: 'publish', backfilled: false },
          { id: 'two', sha: head, sourceSha: head, tag: 'cellar/v2.0.1', kind: 'publish', backfilled: false },
        ],
      }),
    ).toMatchObject([
      { id: 'one', sha: first, items: [{ impact: 'major', kind: 'add', text: 'Added survival mode' }] },
      { id: 'two', sha: head, items: [{ impact: 'patch', kind: 'fix', text: 'Stop the gate sticking' }] },
    ]);
  });
});

it('finds a released branch after squash merge and includes later shared and ordinary commits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-squash-notes-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'games', 'cellar'), { recursive: true });
  mkdirSync(join(dir, 'packages'), { recursive: true });
  writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'one');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const main = run('branch', '--show-current');
  run('checkout', '-qb', 'worker');
  writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'two');
  run('add', '.');
  run('commit', '-qm', 'Add a new game mode');
  const publishedBranch = run('rev-parse', 'HEAD');
  run('checkout', '-q', main);
  run('merge', '--squash', 'worker');
  run('commit', '-qm', 'Add a new game mode (#41)');
  writeFileSync(join(dir, 'packages', 'engine.txt'), 'new weather');
  run('add', '.');
  run('commit', '-qm', 'Add weather effects (#42)');
  writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'three');
  run('add', '.');
  run('commit', '-qm', 'Fix the forest gate');
  const head = run('rev-parse', 'HEAD');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(collectReleaseNotes({ git, base: publishedBranch, head, repoPath: 'games/cellar' })).toMatchObject([
    { source: 'pr:42', impact: 'minor', text: 'Add weather effects' },
    { impact: 'patch', text: 'Fix the forest gate' },
  ]);
});

it('starts after a restore commit and resolves legacy rollback tags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-restore-notes-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'games', 'cellar'), { recursive: true });
  const file = join(dir, 'games', 'cellar', 'game.txt');
  writeFileSync(file, 'one');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  writeFileSync(file, 'two');
  run('add', '.');
  run('commit', '-qm', 'Add forest (#1)');
  writeFileSync(file, 'one');
  run('add', '.');
  run('commit', '-qm', 'restore: game');
  const restore = run('rev-parse', 'HEAD');
  run('tag', '-a', 'cellar/v2.0.0', '-m', 'restore');
  writeFileSync(file, 'fixed');
  run('add', '.');
  run('commit', '-qm', 'Fix the gate (#2)');
  const head = run('rev-parse', 'HEAD');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(resolveReleaseSource(git, 'release', null, 'cellar/v2.0.0')).toBe(restore);
  expect(collectReleaseNotes({ git, base: restore, head, repoPath: 'games/cellar' })).toMatchObject([
    { source: 'pr:2', impact: 'patch', text: 'Fix the gate' },
  ]);
});

it('groups a worker ticket without hiding earlier direct changes and requires its classification', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-ticket-notes-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'games', 'cellar'), { recursive: true });
  const file = join(dir, 'games', 'cellar', 'game.txt');
  writeFileSync(file, 'initial');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const base = run('rev-parse', 'HEAD');
  writeFileSync(file, 'main change');
  run('add', '.');
  run('commit', '-qm', 'Fix a mainline gate');
  run('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(file, 'worker change');
  run('add', '.');
  run('commit', '-qm', 'Add a ticket feature');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(() =>
    collectReleaseNotes({ git, base, head: run('rev-parse', 'HEAD'), repoPath: 'games/cellar', ticket: '42' }),
  ).toThrow('needs a classified release note');
  mkdirSync(join(dir, 'games', 'cellar', 'release-notes'));
  writeFileSync(
    join(dir, 'games', 'cellar', 'release-notes', '42.json'),
    JSON.stringify({ impact: 'minor', text: 'Added a forest' }),
  );
  run('add', '.');
  run('commit', '-qm', 'Document ticket');
  expect(
    collectReleaseNotes({ git, base, head: run('rev-parse', 'HEAD'), repoPath: 'games/cellar', ticket: '42' }),
  ).toMatchObject([
    { text: 'Fix a mainline gate', impact: 'patch' },
    { text: 'Added a forest', impact: 'minor' },
  ]);
  const released = run('rev-parse', 'HEAD');
  expect(collectReleaseNotes({ git, base: released, head: released, repoPath: 'games/cellar', ticket: '42' })).toEqual(
    [],
  );
});

it('finds a squash that also changes another part of the same file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-squash-same-file-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'games', 'cellar'), { recursive: true });
  const file = join(dir, 'games', 'cellar', 'game.txt');
  writeFileSync(file, 'north\nunchanged\nsouth\n');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const main = run('branch', '--show-current');
  run('checkout', '-qb', 'worker');
  writeFileSync(file, 'new north\nunchanged\nsouth\n');
  run('add', '.');
  run('commit', '-qm', 'Add northern level');
  const published = run('rev-parse', 'HEAD');
  run('checkout', '-q', main);
  writeFileSync(file, 'north\nunchanged\nnew south\n');
  run('add', '.');
  run('commit', '-qm', 'Fix southern level');
  run('merge', '--squash', 'worker');
  run('commit', '-qm', 'Add northern level (#41)');
  writeFileSync(file, 'new north\nunchanged\nnew south\nmore\n');
  run('add', '.');
  run('commit', '-qm', 'Fix a later gate (#42)');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(
    collectReleaseNotes({ git, base: published, head: run('rev-parse', 'HEAD'), repoPath: 'games/cellar' }),
  ).toMatchObject([{ source: 'pr:42', text: 'Fix a later gate' }]);
});

it('fetches a release tag created after a checkout was cloned', () => {
  const parent = mkdtempSync(join(tmpdir(), 'ogm-late-tag-'));
  const origin = join(parent, 'origin.git');
  const author = join(parent, 'author');
  const worker = join(parent, 'worker');
  execFileSync('git', ['init', '--bare', '-q', origin]);
  execFileSync('git', ['clone', '-q', origin, author]);
  const run = (...args: string[]) => execFileSync('git', ['-C', author, ...args], { encoding: 'utf8' }).trim();
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(author, 'game.txt'), 'one');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  run('push', '-q', 'origin', 'HEAD');
  execFileSync('git', ['clone', '-q', origin, worker]);
  writeFileSync(join(author, 'game.txt'), 'two');
  run('add', '.');
  run('commit', '-qm', 'Released change');
  const released = run('rev-parse', 'HEAD');
  run('tag', '-a', 'cellar/v1.0.0', '-m', 'release');
  run('push', '-q', 'origin', 'cellar/v1.0.0');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', worker, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(resolveReleaseSource(git, 'release', released, 'cellar/v1.0.0')).toBe(released);
});

it('ships an unclassified merged PR under its title until a note covers it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-classify-notes-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(dir, 'game.txt'), 'initial');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const base = run('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'game.txt'), 'survival');
  run('add', '.');
  run('commit', '-qm', 'Survival mode (#43)');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  const collect = () =>
    collectReleaseNotes({ git, base, head: run('rev-parse', 'HEAD'), repoPath: '', requireClassified: true });
  // A merged change without a note must still publish (it would otherwise block every later fix to the game).
  expect(collect()).toMatchObject([{ source: 'pr:43', impact: 'patch', text: 'Survival mode' }]);
  mkdirSync(join(dir, 'release-notes'));
  writeFileSync(
    join(dir, 'release-notes', '42.json'),
    JSON.stringify({ impact: 'major', text: 'Added survival mode', covers: ['pr:43'] }),
  );
  run('add', '.');
  run('commit', '-qm', 'Classify survival mode');
  expect(collect()).toMatchObject([{ impact: 'major', text: 'Added survival mode' }]);
});

it('does not accept a moved tag in place of the stored release source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-moved-tag-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(dir, 'game.txt'), 'one');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  run('tag', 'cellar/v1.0.0');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(() => resolveReleaseSource(git, 'release', 'f'.repeat(40), 'cellar/v1.0.0')).toThrow('does not match');
});

it('does not mistake a note-only partial merge for the released code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-partial-release-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(dir, 'game.txt'), 'one\n');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const main = run('branch', '--show-current');
  run('checkout', '-qb', 'worker');
  mkdirSync(join(dir, 'release-notes'));
  writeFileSync(join(dir, 'release-notes', '42.json'), JSON.stringify({ impact: 'minor', text: 'Added a forest' }));
  run('add', '.');
  run('commit', '-qm', 'Document ticket');
  writeFileSync(join(dir, 'game.txt'), 'one\nforest\n');
  run('add', '.');
  run('commit', '-qm', 'Add forest');
  const released = run('rev-parse', 'HEAD');
  run('checkout', '-q', main);
  mkdirSync(join(dir, 'release-notes'));
  writeFileSync(join(dir, 'release-notes', '42.json'), JSON.stringify({ impact: 'minor', text: 'Added a forest' }));
  run('add', '.');
  run('commit', '-qm', 'Partial merge');
  writeFileSync(join(dir, 'game.txt'), 'one\nforest\n');
  run('add', '.');
  run('commit', '-qm', 'Complete merge');
  writeFileSync(join(dir, 'game.txt'), 'one\nforest\ngate\n');
  run('add', '.');
  run('commit', '-qm', 'Fix gate (#43)');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(collectReleaseNotes({ git, base: released, head: run('rev-parse', 'HEAD'), repoPath: '' })).toMatchObject([
    { source: 'pr:43', text: 'Fix gate' },
  ]);
});

it('does not confuse identical edits in different functions when matching a squash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-ambiguous-squash-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  const file = join(dir, 'game.js');
  const base = 'function alpha() {\n  return false;\n}\n\nfunction beta() {\n  return false;\n}\n';
  writeFileSync(file, base);
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const main = run('branch', '--show-current');
  run('checkout', '-qb', 'worker');
  writeFileSync(file, base.replace('function alpha() {\n  return false;', 'function alpha() {\n  return true;'));
  run('add', '.');
  run('commit', '-qm', 'Fix alpha');
  const released = run('rev-parse', 'HEAD');
  run('checkout', '-q', main);
  writeFileSync(file, base.replace('function beta() {\n  return false;', 'function beta() {\n  return true;'));
  run('add', '.');
  run('commit', '-qm', 'Fix beta');
  writeFileSync(file, 'function alpha() {\n  return true;\n}\n\nfunction beta() {\n  return true;\n}\n');
  run('add', '.');
  run('commit', '-qm', 'Fix alpha (#42)');
  writeFileSync(file, 'function alpha() {\n  return true;\n}\n\nfunction beta() {\n  return true;\n}\n// later\n');
  run('add', '.');
  run('commit', '-qm', 'Fix gate (#43)');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(collectReleaseNotes({ git, base: released, head: run('rev-parse', 'HEAD'), repoPath: '' })).toMatchObject([
    { source: 'pr:43', text: 'Fix gate' },
  ]);
});

it('stages classified notes with their exact previous release boundary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-staged-notes-'));
  const stage = mkdtempSync(join(tmpdir(), 'ogm-notes-artifact-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(dir, 'game.txt'), 'one');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const base = run('rev-parse', 'HEAD');
  mkdirSync(join(dir, 'release-notes'));
  writeFileSync(
    join(dir, 'release-notes', '42.json'),
    JSON.stringify({ impact: 'major', text: 'Added survival mode' }),
  );
  run('add', '.');
  run('commit', '-qm', 'Add survival mode (#42)');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  stageReleaseNotes(git, stage, run('rev-parse', 'HEAD'), {
    publishedReleaseId: 'release',
    publishedBuildSha: base,
    publishedTag: 'v1.0.0',
    repoPath: '',
    repoVisibility: 'private',
  });
  expect(JSON.parse(readFileSync(join(stage, '.ogm-release-notes.json'), 'utf8'))).toMatchObject({
    baseReleaseId: 'release',
    baseSha: base,
    entries: [{ impact: 'major', text: 'Added survival mode' }],
  });
});

it('starts a new game at its own creation rather than older shared-package commits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-first-release-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'packages/core'), { recursive: true });
  writeFileSync(join(dir, 'packages/core/index.js'), 'platform');
  run('add', '.');
  run('commit', '-qm', 'Unclassified old platform');
  mkdirSync(join(dir, 'games/cellar/release-notes'), { recursive: true });
  writeFileSync(join(dir, 'games/cellar/game.js'), 'game');
  writeFileSync(
    join(dir, 'games/cellar/release-notes/42.json'),
    JSON.stringify({ impact: 'major', text: 'Added the cellar' }),
  );
  run('add', '.');
  run('commit', '-qm', 'Create cellar');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(
    collectReleaseNotes({
      git,
      base: null,
      head: run('rev-parse', 'HEAD'),
      repoPath: 'games/cellar',
      requireClassified: true,
    }),
  ).toMatchObject([{ impact: 'major', text: 'Added the cellar' }]);
});

it('ignores conflicts outside the game while proving a squash boundary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-unrelated-conflict-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'games/cellar'), { recursive: true });
  const game = join(dir, 'games/cellar/game.txt');
  writeFileSync(game, 'north\nunchanged\nsouth\n');
  writeFileSync(join(dir, 'README.md'), 'base\n');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const main = run('branch', '--show-current');
  run('checkout', '-qb', 'worker');
  writeFileSync(game, 'new north\nunchanged\nsouth\n');
  writeFileSync(join(dir, 'README.md'), 'worker\n');
  run('add', '.');
  run('commit', '-qm', 'Add north');
  const released = run('rev-parse', 'HEAD');
  run('checkout', '-q', main);
  writeFileSync(game, 'north\nunchanged\nnew south\n');
  writeFileSync(join(dir, 'README.md'), 'main\n');
  run('add', '.');
  run('commit', '-qm', 'Update south');
  writeFileSync(game, 'new north\nunchanged\nnew south\n');
  run('add', '.');
  run('commit', '-qm', 'Add north (#42)');
  writeFileSync(game, 'new north\nunchanged\nnew south\nlater\n');
  run('add', '.');
  run('commit', '-qm', 'Fix gate (#43)');
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  expect(
    collectReleaseNotes({ git, base: released, head: run('rev-parse', 'HEAD'), repoPath: 'games/cellar' }),
  ).toMatchObject([{ source: 'pr:43', text: 'Fix gate' }]);
});
