import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { collectReleaseNotes } from '../src/publish-release-notes.js';

const repoPath = 'games/blobs';
let dir: string;
let base: string;

const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const write = (path: string) => writeFileSync(join(dir, repoPath, path), path);
const commit = (title: string, body = '') => {
  run('add', '.');
  run('commit', '-qm', title, '-m', body);
};
const collect = (options: { requireClassified?: boolean; ticket?: string } = {}) =>
  collectReleaseNotes({
    git: (args) => {
      const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
      return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
    },
    base,
    head: run('rev-parse', 'HEAD'),
    repoPath,
    ...options,
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ogm-internal-release-notes-'));
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'diff.renames', 'true');
  for (const subdir of ['qa', 'docs', 'review', 'tests']) mkdirSync(join(dir, repoPath, subdir), { recursive: true });
  write('game.txt');
  write('qa/old-checklist.txt');
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '{"importers":{"games/blobs":{},"games/house-of-loki":{}}}');
  commit('Initial game');
  base = run('rev-parse', 'HEAD');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('omits internal-only merged changes from classified releases and historical changelogs', () => {
  run('rm', `${repoPath}/qa/old-checklist.txt`);
  write('docs/design.txt');
  write('review/new-look.txt');
  write('tests/regression.txt');
  commit('Clarify design and QA (#1942)');
  expect(collect({ requireClassified: true })).toEqual([]);
  expect(collect()).toEqual([]);
});

it('allows an internal-only worker preview without a ticket note', () => {
  run('update-ref', 'refs/remotes/origin/main', base);
  write('qa/current-checklist.txt');
  commit('Clarify browser wording');
  expect(collect({ requireClassified: true, ticket: '1942' })).toEqual([]);
});

it.each(['removed', 'moved into QA'])('requires a note when a player-facing file is %s', (operation) => {
  write('docs/design.txt');
  commit('Clarify the design (#1941)');
  if (operation === 'removed') run('rm', `${repoPath}/game.txt`);
  else run('mv', `${repoPath}/game.txt`, `${repoPath}/qa/game.txt`);
  write('qa/current-checklist.txt');
  commit('Change the game and QA checklist (#1942)');
  expect(() => collect({ requireClassified: true })).toThrow('Unclassified changes: pr:1942');
});

it('keeps a sibling game’s lockfile edit with that game while classifying standalone lockfile changes', () => {
  const loki = join(dir, 'games/house-of-loki');
  mkdirSync(join(loki, 'release-notes'), { recursive: true });
  writeFileSync(join(loki, 'package.json'), '{}');
  writeFileSync(join(loki, 'release-notes/1555.json'), '{"impact":"patch","text":"Fixed game audio"}');
  writeFileSync(
    join(dir, 'pnpm-lock.yaml'),
    JSON.stringify({
      importers: { 'games/blobs': {}, 'games/house-of-loki': { dependencies: { 'mgba-wasm': { version: '0.3.1' } } } },
    }),
  );
  commit('Fix House of Loki audio (#1942)');
  expect(collect({ requireClassified: true })).toEqual([]);

  writeFileSync(join(dir, 'pnpm-lock.yaml'), 'shared package changes');
  commit('Update shared dependencies (#1943)');
  expect(() => collect({ requireClassified: true })).toThrow('Unclassified changes: pr:1943');
});

it('omits automated core bumps with the generated file set and still classifies bumps containing gameplay edits', () => {
  mkdirSync(join(dir, 'vendor/core/abcdef'), { recursive: true });
  writeFileSync(join(dir, 'vendor/core/abcdef/package.json'), '{}');
  writeFileSync(join(dir, 'vendor/core.json'), '{}');
  writeFileSync(join(dir, 'pnpm-lock.yaml'), 'pin generated core packages');
  write('package.json');
  commit('Merge pull request #1918 from example/executor/core-bump', 'Bump Game Maker core');
  expect(collect({ requireClassified: true })).toEqual([]);

  mkdirSync(join(dir, 'vendor/core/abc123'));
  writeFileSync(join(dir, 'vendor/core/abc123/package.json'), '{}');
  writeFileSync(join(dir, 'vendor/core.json'), '{"version":2}');
  writeFileSync(join(dir, repoPath, 'game.txt'), 'changed gameplay');
  commit('Merge pull request #1919 from example/executor/core-bump', 'Bump Game Maker core');
  expect(() => collect({ requireClassified: true })).toThrow('Unclassified changes: pr:1919');
});
