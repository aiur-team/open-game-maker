import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { collectReleaseNotes } from '../src/publish-release-notes.js';

/* Blobs 2026-12-19: a merged note with kind "feature" blocked every publish. The fix on main could not help while the
   bad revision stayed in the release range, so a note corrected by head must publish its corrected text. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-release-corrected-'));
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  mkdirSync(join(dir, 'games', 'cellar', 'release-notes'), { recursive: true });
  writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'one');
  run('add', '.');
  run('commit', '-qm', 'Initial game');
  const note = (body: object, message: string) => {
    writeFileSync(join(dir, 'games', 'cellar', 'release-notes', '7.json'), JSON.stringify(body));
    run('add', '.');
    run('commit', '-qm', message);
    return run('rev-parse', 'HEAD');
  };
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  const drop = (message: string) => {
    run('rm', '-q', join('games', 'cellar', 'release-notes', '7.json'));
    run('commit', '-qm', message);
    return run('rev-parse', 'HEAD');
  };
  return { base: run('rev-parse', 'HEAD'), note, drop, git, run, dir };
}

it('publishes a release note corrected later in the same range', () => {
  const { base, note, git } = repo();
  note({ impact: 'minor', kind: 'feature', text: 'Auras glow' }, 'Add auras');
  const head = note({ impact: 'minor', kind: 'add', text: 'Auras glow' }, 'Fix the note kind');
  expect(collectReleaseNotes({ git, base, head, repoPath: 'games/cellar' })).toMatchObject([
    { impact: 'minor', kind: 'add', text: 'Auras glow' },
  ]);
});

it('publishes past a release note deleted later in the same range', () => {
  const { base, note, drop, git } = repo();
  note({ impact: 'minor', kind: 'feature', text: 'Auras glow' }, 'Add auras');
  const head = drop('Remove the bad note');
  expect(() => collectReleaseNotes({ git, base, head, repoPath: 'games/cellar' })).not.toThrow();
});

it('still refuses a release note that is invalid at head', () => {
  const { base, note, git } = repo();
  const head = note({ impact: 'minor', kind: 'feature', text: 'Auras glow' }, 'Add auras');
  expect(() => collectReleaseNotes({ git, base, head, repoPath: 'games/cellar' })).toThrow(
    'Invalid release note: games/cellar/release-notes/7.json',
  );
});

it('gives the same reason as the pull request check for a note that is too long', () => {
  const { base, note, git } = repo();
  const head = note({ impact: 'patch', text: 'a'.repeat(241) }, 'Long note');
  expect(() => collectReleaseNotes({ git, base, head, repoPath: 'games/cellar' })).toThrow(
    'release-notes/7.json: text is 241 characters, the limit is 240',
  );
});

it('takes a numbered note as the ticket’s note', () => {
  const { base, git, run, dir } = repo();
  run('update-ref', 'refs/remotes/origin/main', base);
  writeFileSync(join(dir, 'games', 'cellar', 'game.txt'), 'two');
  writeFileSync(join(dir, 'games', 'cellar', 'release-notes', '7-2.json'), '{"impact":"patch","text":"Fixed it"}');
  run('add', '.');
  run('commit', '-qm', 'Fix the gate');
  const head = run('rev-parse', 'HEAD');
  expect(collectReleaseNotes({ git, base, head, repoPath: 'games/cellar', ticket: '7' })).toMatchObject([
    { text: 'Fixed it' },
  ]);
});
