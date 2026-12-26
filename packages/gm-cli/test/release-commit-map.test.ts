import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readFacts } from '../src/publish-facts.js';
import { stageReleaseNotes } from '../src/publish-note-stage.js';
import { resolveReleaseSource } from '../src/publish-release-notes.js';
import { findRepoMove, readRepoMove, repoMovesDirectory } from '../src/release-commit-map.js';
import { planChangelogBackfill } from '../src/release-changelog-backfill.js';

const OLD = 'studio/games';
const NEW = 'studio/lantern';
const [owner, name] = NEW.split('/') as [string, string];
const temp = () => mkdtempSync(join(tmpdir(), 'ogm-repo-move-'));

function repository() {
  const dir = temp();
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 'Test');
  run('config', 'user.email', 'test@example.invalid');
  const commit = (path: string, text: string, message: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    run('add', '.');
    run('commit', '-qm', message);
    return run('rev-parse', 'HEAD');
  };
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  return { run, commit, git };
}

function writeMap(commits: Record<string, string>, text?: string) {
  const home = temp();
  mkdirSync(repoMovesDirectory(home), { recursive: true });
  writeFileSync(
    join(repoMovesDirectory(home), 'game_1.json'),
    text ?? JSON.stringify({ oldRepo: OLD, newRepo: NEW, commits }),
  );
  return home;
}

/** The shared repo released the game twice, the second time from a commit that only touched another game. */
function movedGame() {
  const old = repository();
  const first = old.commit('games/lantern/game.txt', 'one', 'Add the lantern game (#1)');
  const second = old.commit('games/lantern/game.txt', 'two', 'Fix the gate (#2)');
  const elsewhere = old.commit('games/other/game.txt', 'one', 'Add another game (#3)');
  const moved = repository();
  const newFirst = moved.commit('game.txt', 'one', 'Add the lantern game (#1)');
  const newSecond = moved.commit('game.txt', 'two', 'Fix the gate (#2)');
  moved.run('tag', 'lantern/v1.0.1', newSecond);
  const head = moved.commit('game.txt', 'three', 'Add rain (#4)');
  return { git: moved.git, first, second, elsewhere, newFirst, newSecond, head };
}

const facts = (publishedBuildSha: string) => ({
  publishedReleaseId: 'rel_2',
  publishedBuildSha,
  publishedTag: 'lantern/v1.0.1',
  repoPath: '',
  repoVisibility: 'private' as const,
});

describe('a game that moved to its own repository', () => {
  it('publishes with exactly the notes since its last release in the old repository', () => {
    const game = movedGame();
    const move = readRepoMove(writeMap({ [game.second]: game.newSecond }), 'game_1', { owner, name });
    const stage = temp();
    stageReleaseNotes(game.git, stage, game.head, { ...facts(game.second), move });
    const notes = JSON.parse(readFileSync(join(stage, '.ogm-release-notes.json'), 'utf8'));
    expect(notes.baseSha).toBe(game.newSecond);
    expect(notes.entries.map(({ text }: { text: string }) => text)).toEqual(['Add rain']);
  });

  it('accepts a release whose commit touched only another game', () => {
    const game = movedGame();
    const move = readRepoMove(writeMap({ [game.elsewhere]: game.newSecond }), 'game_1', { owner, name });
    expect(resolveReleaseSource(game.git, 'rel_2', game.elsewhere, 'lantern/v1.0.1', move)).toBe(game.newSecond);
  });

  it('names the file and the commit when a release is missing from the map', () => {
    const game = movedGame();
    const home = writeMap({ [game.first]: game.newFirst });
    const move = readRepoMove(home, 'game_1', { owner, name });
    for (const tag of ['lantern/v1.0.1', 'lantern/v9.0.0']) {
      expect(() => resolveReleaseSource(game.git, 'rel_2', game.second, tag, move)).toThrow(
        `${join(repoMovesDirectory(home), 'game_1.json')} has no entry for its released commit ${game.second}. Add `,
      );
    }
  });

  it('still refuses a tag that names another commit than the translated one', () => {
    const game = movedGame();
    const move = readRepoMove(writeMap({ [game.second]: 'f'.repeat(40) }), 'game_1', { owner, name });
    expect(() => resolveReleaseSource(game.git, 'rel_2', game.second, 'lantern/v1.0.1', move)).toThrow(
      'does not match',
    );
  });

  it('uses releases made after the move as they are', () => {
    const game = movedGame();
    const move = readRepoMove(writeMap({ [game.second]: game.newSecond }), 'game_1', { owner, name });
    expect(resolveReleaseSource(game.git, 'rel_3', game.head, 'lantern/v1.1.0', move)).toBe(game.head);
  });

  it('backfills changelogs across the move and keeps the build ids the database knows', () => {
    const game = movedGame();
    const move = readRepoMove(writeMap({ [game.first]: game.newFirst, [game.elsewhere]: game.newSecond }), 'game_1', {
      owner,
      name,
    });
    const release = (id: string, sha: string) =>
      ({ id, sha, sourceSha: sha, tag: `lantern/${id}`, kind: 'publish', backfilled: false }) as const;
    const releases = [release('v1.0.0', game.first), release('v1.0.1', game.elsewhere), release('v1.1.0', game.head)];
    const plan = planChangelogBackfill({ releases, git: game.git, repoPath: '', limit: 2, move });
    expect(plan.map(({ sha, items }) => [sha, items.map(({ text }) => text)])).toEqual([
      [game.elsewhere, ['Fix the gate']],
      [game.head, ['Add rain']],
    ]);
  });

  it('translates the serving and reviewed commits that publish compares with the new history', async () => {
    const game = movedGame();
    const answer = {
      game: { id: 'game_1', slug: 'lantern', repo: { path: '', owner, name } },
      latestPrototypeReview: { sha: game.elsewhere },
      build: { gitSha: game.head },
      publishedBuild: { gitSha: game.elsewhere, releaseId: 'rel_2', gitTag: 'lantern/v1.0.1' },
      servingBuild: { id: 'build_2', gitSha: game.elsewhere, releaseId: 'rel_2' },
    };
    const read = (home: string) =>
      readFacts('http://api', 'token', 'lantern', async () => ({ status: 200, body: JSON.stringify(answer) }), home);
    expect(await read(writeMap({ [game.elsewhere]: game.newSecond }))).toMatchObject({
      lastReviewedSha: game.newSecond,
      servingBuildSha: game.newSecond,
      previousBuildSha: game.head,
      publishedBuildSha: game.elsewhere,
      move: { newRepo: NEW },
    });
    const unmoved = await read(temp());
    expect(unmoved).toMatchObject({ lastReviewedSha: game.elsewhere, servingBuildSha: game.elsewhere });
    expect(unmoved).not.toHaveProperty('move');
  });
});

describe('the release commit map file', () => {
  it('is optional and is ignored while the game is registered at its old repository', () => {
    expect(readRepoMove(temp(), 'game_1', { owner, name })).toBeNull();
    expect(readRepoMove(writeMap({}), 'game_1', { owner: 'Studio', name: 'games' })).toBeNull();
  });

  it('refuses a broken file and one for another repository', () => {
    const read = (text: string) => readRepoMove(writeMap({}, text), 'game_1', { owner, name });
    for (const text of [
      '{"oldRepo":',
      '[]',
      JSON.stringify({ oldRepo: OLD, newRepo: NEW }),
      JSON.stringify({ oldRepo: OLD, newRepo: NEW, commits: { abc: 'def' } }),
      JSON.stringify({ oldRepo: OLD, newRepo: OLD, commits: {} }),
    ])
      expect(() => read(text), text).toThrow(/game_1\.json is broken/u);
    expect(() => readRepoMove(writeMap({}), 'game_1', { owner, name: 'other' })).toThrow('is for studio/lantern');
  });

  it('is found by the checkout’s origin for the builder hook, past another game’s broken file', () => {
    const home = writeMap({});
    writeFileSync(join(repoMovesDirectory(home), 'broken.json'), '{');
    expect(findRepoMove(home, `https://github.com/${NEW}.git\n`)?.newRepo).toBe(NEW);
    expect(findRepoMove(home, `https://github.com/${OLD}.git`)).toBeNull();
    expect(findRepoMove(temp(), `https://github.com/${NEW}`)).toBeNull();
  });
});
