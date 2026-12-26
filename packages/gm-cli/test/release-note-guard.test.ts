import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { releaseNoteProblems } from '../src/release-note-guard.js';

const scratch: string[] = [];
afterEach(() => {
  for (const repo of scratch.splice(0)) rmSync(repo, { recursive: true, force: true });
});

function repoFixture({ unreadableLockfile = false } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'ogm-release-note-guard-'));
  scratch.push(repo);
  const git = (args: string[]) => {
    if (unreadableLockfile && args[0] === 'show' && args[1]?.endsWith(':pnpm-lock.yaml')) {
      return { ok: false, out: '', err: 'unavailable blob' };
    }
    const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  const run = (...args: string[]) => {
    const result = git(args);
    if (!result.ok) throw new Error(result.err);
    return result.out.trim();
  };
  const write = (path: string, content = 'new') => {
    const file = join(repo, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const note = (game: string, ticket = '42', content = '{"impact":"patch","text":"Fixed the gate"}') =>
    write(`games/${game}/release-notes/${ticket}.json`, content);
  const commit = () => {
    run('add', '-A');
    run('commit', '-qm', 'Test change');
    return run('rev-parse', 'HEAD');
  };
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  for (const game of ['blobs', 'cellar']) {
    write(`games/${game}/gm.manifest.json`, '{}');
    write(`games/${game}/src/main.ts`, 'old');
  }
  note('cellar', '41');
  write('games/cellar/qa/old.md', 'old');
  write('pnpm-lock.yaml', '{"importers":{"games/blobs":{},"games/cellar":{}}}');
  const base = commit();
  return {
    write,
    run,
    note,
    check: (branch = 'aiur/42', from = base) => releaseNoteProblems({ git, base: from, head: commit(), branch }),
  };
}

it('allows changes in the four internal directories without a release note', () => {
  const { write, run, check } = repoFixture();
  for (const dir of ['qa', 'docs', 'review', 'tests']) write(`games/cellar/${dir}/nested/change.txt`);
  write('docs/cellar/CONTEXT.md');
  run('rm', 'games/cellar/qa/old.md');
  expect(check()).toEqual([]);
});

it('requires the current ticket’s changed note for each game with player-facing changes', () => {
  const { write, note, check } = repoFixture();
  write('games/cellar/src/main.ts');
  write('games/blobs/src/docs/title.ts');
  note('cellar');
  note('blobs', '41');
  expect(check('aiur/42-forest-fix')).toEqual([expect.stringContaining('games/blobs/release-notes/42.json')]);
});

it('counts both sides of a move from runtime into an internal directory', () => {
  const { run, check } = repoFixture();
  run('mv', 'games/cellar/src/main.ts', 'games/cellar/qa/removed.ts');
  expect(check()).toEqual([expect.stringContaining('games/cellar/release-notes/42.json')]);
});

it('rejects malformed changed notes even in an internal-only or backfill PR', () => {
  const { note, check } = repoFixture();
  note('cellar', '42', '{"impact":"internal","text":"Updated the checklist"}');
  expect(check()).toEqual([expect.stringContaining('Invalid release note: games/cellar/release-notes/42.json')]);
});

it('allows a valid note-only historical backfill and an updated note for a later PR on the same ticket', () => {
  const { write, note, check } = repoFixture();
  note('blobs', '42', '{"impact":"patch","text":"Fixed the ball","covers":["pr:31"]}');
  expect(check()).toEqual([]);
  write('games/cellar/src/main.ts');
  note('cellar', '41', '{"impact":"patch","text":"Fixed the forest gate"}');
  expect(check('aiur/41')).toEqual([]);
});

it('scopes a game manifest and lockfile change to the owning game', () => {
  const { write, note, check } = repoFixture();
  write('games/cellar/package.json', '{}');
  write('docs/cellar/CONTEXT.md');
  write(
    'pnpm-lock.yaml',
    JSON.stringify({
      importers: { 'games/blobs': {}, 'games/cellar': { dependencies: { phaser: { version: '4.1.0' } } } },
    }),
  );
  note('cellar');
  expect(check()).toEqual([]);
});

it.each([
  ['a sibling importer', { importers: { 'games/blobs': { dependencies: { phaser: '4.1.1' } }, 'games/cellar': {} } }],
  ['shared settings', { importers: { 'games/blobs': {}, 'games/cellar': {} }, overrides: { phaser: '4.1.1' } }],
])('requires classification for %s changed alongside a game manifest', (_scope, lock) => {
  const { write, note, check } = repoFixture();
  write('games/cellar/package.json', '{}');
  write('pnpm-lock.yaml', JSON.stringify(lock));
  note('cellar');
  expect(check()).toEqual([expect.stringContaining('games/blobs/release-notes/42.json')]);
});

it('requires a note per game when shared player-facing files change', () => {
  const { write, note, check } = repoFixture();
  write('packages/engine/src/main.ts');
  note('cellar');
  expect(check()).toEqual([expect.stringContaining('games/blobs/release-notes/42.json')]);
});

// open-games #2081 moved three games to a new core and was asked for notes on two games it did not touch.
it('asks only the games that move to a new core for a note', () => {
  const { write, note, check } = repoFixture();
  const sdk = 'file:vendor/core/new-pin/gm-sdk.tgz';
  write('games/cellar/package.json', '{}');
  write('vendor/core/new-pin/gm-sdk.tgz');
  write('scripts/editor-categories.mjs');
  write(
    'pnpm-lock.yaml',
    JSON.stringify({
      overrides: { '@gm/sdk@new-pin': sdk },
      importers: { 'games/blobs': {}, 'games/cellar': { dependencies: { '@gm/sdk': sdk } } },
    }),
  );
  expect(check()).toEqual([expect.stringContaining('games/cellar/release-notes/42.json')]);
  note('cellar');
  expect(check()).toEqual([]);
});

it('needs no note when only the repository root’s own tools change', () => {
  const { write, check } = repoFixture();
  write('package.json', '{}');
  write('scripts/check-pr.mjs');
  write(
    'pnpm-lock.yaml',
    '{"importers":{".":{"devDependencies":{"@ogm/gm-cli":"new"}},"games/blobs":{},"games/cellar":{}}}',
  );
  expect(check()).toEqual([]);
});

it('requires every game’s note when a vendored core already in use is rewritten', () => {
  const { write, run, check } = repoFixture();
  write('vendor/core/pin/gm-sdk.tgz', 'old');
  run('add', '-A');
  run('commit', '-qm', 'Vendor a core');
  const base = run('rev-parse', 'HEAD');
  write('vendor/core/pin/gm-sdk.tgz', 'rewritten');
  expect(check('aiur/42', base)).toHaveLength(2);
});

it('reports a Git read failure when a modified lockfile blob is unavailable', () => {
  const { write, note, check } = repoFixture({ unreadableLockfile: true });
  write('games/cellar/package.json', '{}');
  write('pnpm-lock.yaml', '{"importers":{"games/blobs":{},"games/cellar":{"dependencies":{"phaser":"4.1.0"}}}}');
  note('cellar');
  expect(check).toThrow('Could not read the changed lockfile for release notes.');
});

it('allows an executor core bump limited to generated core pins', () => {
  const { write, check } = repoFixture();
  write('games/cellar/package.json', '{}');
  write('pnpm-lock.yaml');
  write('vendor/core.json');
  write('vendor/core/some-pin/gm-sdk.tgz');
  expect(check('executor/core-bump')).toEqual([]);
  write('games/cellar/src/main.ts');
  expect(check('executor/core-bump')).toContainEqual(
    expect.stringContaining('games/cellar/release-notes/<ticket>.json'),
  );
});

it('accepts a ticket’s numbered note, and no other ticket’s', () => {
  const { write, note, check } = repoFixture();
  write('games/cellar/src/main.ts');
  note('cellar', '420-4');
  expect(check()).toEqual([expect.stringContaining('games/cellar/release-notes/42.json')]);
  note('cellar', '42-4');
  expect(check()).toEqual([]);
});

it('names the file and the limit for a note that is too long', () => {
  const { note, check } = repoFixture();
  note('cellar', '42', JSON.stringify({ impact: 'patch', text: 'a'.repeat(241) }));
  expect(check()).toEqual([
    expect.stringContaining('games/cellar/release-notes/42.json: text is 241 characters, the limit is 240.'),
  ]);
});
