import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isExpected, type GmContext } from '../src/command.js';
import { command as backfillCommand } from '../src/commands/release/changelog-backfill.js';
import { readFacts } from '../src/publish-facts.js';
import { stageReleaseNotes } from '../src/publish-note-stage.js';
import { resolveReleaseSource } from '../src/publish-release-notes.js';
import { findRepoMove, readRepoMove, repoMovesDirectory } from '@ogm/game-repo-template/release-commit-map';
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
  return { dir, run, commit, git };
}

function writeMap(commits: Record<string, string>, text?: string) {
  const home = temp();
  mkdirSync(repoMovesDirectory(home), { recursive: true });
  writeFileSync(
    join(repoMovesDirectory(home), 'game_1.json'),
    text ?? JSON.stringify({ oldRepo: OLD, newRepo: NEW, commits, setup: 'e'.repeat(40) }),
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
  return { git: moved.git, run: moved.run, dir: moved.dir, first, second, elsewhere, newFirst, newSecond, head };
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
        `its released commit ${game.second} is not in ~/.config/ogm/repo-moves/game_1.json. `,
      );
    }
  });

  it('refuses an entry that names another commit than the release tag, even an existing one', () => {
    const game = movedGame();
    for (const wrong of [game.newFirst, 'f'.repeat(40)]) {
      const move = readRepoMove(writeMap({ [game.second]: wrong }), 'game_1', { owner, name });
      expect(() => resolveReleaseSource(game.git, 'rel_2', game.second, 'lantern/v1.0.1', move)).toThrow(
        `The release tag lantern/v1.0.1 names ${game.newSecond}, but `,
      );
    }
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
});

describe('the entry points of a moved game', () => {
  it('prepares the builder hook’s notes from the checkout alone', async () => {
    const game = movedGame();
    game.run('remote', 'add', 'origin', `https://github.com/${NEW}.git`);
    const args = [game.dir, game.elsewhere, game.head, '', 'private', 'rel_2', 'lantern/v1.0.1'];
    const run = async (home: string) => {
      vi.stubEnv('HOME', home);
      vi.resetModules();
      const written = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
      const argv = process.argv;
      process.argv = ['node', 'helper', ...args];
      try {
        await import('../src/publish-release-notes-helper.js');
        return JSON.parse(String(written.mock.lastCall![0]));
      } finally {
        process.argv = argv;
        written.mockRestore();
        vi.unstubAllEnvs();
      }
    };
    const notes = await run(writeMap({ [game.elsewhere]: game.newSecond }));
    expect(notes.baseSha).toBe(game.newSecond);
    expect(notes.entries.map(({ text }: { text: string }) => text)).toEqual(['Add rain']);
    await expect(run(temp())).rejects.toThrow('does not match');
  });

  it('gives the backfill command the map of the registered game', async () => {
    const game = movedGame();
    const release = (id: string, sha: string) => ({ id, sha, sourceSha: sha, tag: `lantern/${id}`, kind: 'publish' });
    const answers = [
      { game: { id: 'game_1', repo: { path: '', owner, name } }, daemon: { checkoutPath: game.dir } },
      {
        releases: [
          { ...release('v1.0.0', game.first), backfilled: true },
          { ...release('v1.0.1', game.elsewhere), backfilled: false },
        ],
      },
    ];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(answers.shift())));
    const lines: string[] = [];
    const context = {
      cwd: game.dir,
      home: writeMap({ [game.first]: game.newFirst, [game.elsewhere]: game.newSecond }),
      env: { OGM_INTERNAL_TOKEN: 'token' },
      out: (line: string) => lines.push(line),
    } as unknown as GmContext;
    try {
      await backfillCommand.run(context, ['lantern'], { api: 'http://127.0.0.1:1' });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(JSON.parse(lines[0]!).entries).toMatchObject([{ sha: game.elsewhere, items: [{ text: 'Fix the gate' }] }]);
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
  it('ends a command with its message, not a stack', () => {
    try {
      readRepoMove(writeMap({}, '{'), 'game_1', { owner, name });
    } catch (error) {
      expect(isExpected(error)).toBe(true);
    }
    expect.assertions(1);
  });

  it('is optional and is ignored while the game is registered at its old repository', () => {
    expect(readRepoMove(temp(), 'game_1', { owner, name })).toBeNull();
    expect(readRepoMove(writeMap({}), 'game_1', { owner: 'Studio', name: 'games' })).toBeNull();
  });

  it('refuses a broken file and one for another repository', () => {
    const read = (text: string) => readRepoMove(writeMap({}, text), 'game_1', { owner, name });
    for (const text of [
      '{"oldRepo":',
      '[]',
      JSON.stringify({ oldRepo: OLD, newRepo: NEW, setup: 'e'.repeat(40) }),
      JSON.stringify({ oldRepo: OLD, newRepo: NEW, commits: {} }),
      JSON.stringify({ oldRepo: OLD, newRepo: NEW, commits: { abc: 'def' }, setup: 'e'.repeat(40) }),
      JSON.stringify({ oldRepo: OLD, newRepo: OLD, commits: {}, setup: 'e'.repeat(40) }),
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
