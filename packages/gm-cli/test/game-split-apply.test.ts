import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { splitGame, type SplitOptions } from '../src/game-split/split.js';
import { sharedRepository, splitEnvironment } from './game-split-fixture.js';

// Building core and two games takes minutes; the documented dry run of a real game covers those steps.
vi.mock('../src/game-split/build.js', async (original) => ({
  ...(await original<object>()),
  pinCore: async ({ game }: { game: string }) => writeFileSync(join(game, 'pinned.json'), '{}'),
  buildOldLayout: (_source: unknown, _slug: string, directory: string) => {
    mkdirSync(directory);
    writeFileSync(join(directory, 'index.html'), 'game');
    return directory;
  },
  buildNewLayout: (_git: unknown, directory: string) => {
    mkdirSync(join(directory, 'dist'));
    writeFileSync(join(directory, 'dist', 'index.html'), 'game');
    return { dist: join(directory, 'dist'), stray: ['public/staged.png'] };
  },
}));
vi.mock('@ogm/commit/local-boundary', async (original) => ({
  ...(await original<object>()),
  checkLocalBoundary: async () => ({
    verdict: { allowed: false, reasons: [1, 2].map((path) => ({ code: 'rights', path, detail: 'no grant' })) },
    blocklistUnavailable: true,
    libraryUnavailable: false,
  }),
}));

function options(changes: Partial<SplitOptions> = {}): SplitOptions {
  const shared = sharedRepository();
  return {
    ...{ slug: 'lantern', gameId: 'game_1', publishedSha: shared.merged, privateInstance: false },
    ...{ source: shared.dir, newRepo: 'studio/lantern', core: '/nonexistent', blocklistFile: '/nonexistent' },
    ...{ out: mkdtempSync(join(tmpdir(), 'ogm-split-out-')), assetsRoot: null, build: true, apply: true },
    ...{ env: splitEnvironment(shared.dir), say: () => {} },
    ...changes,
  };
}

it('keeps the finished repository and its map, and never overwrites an earlier result', async () => {
  const input = options();
  const { report, directory } = await splitGame(input);
  expect(report.releases.published).toBe('mapped');
  expect(report.build).toEqual({ files: 1, stampsOnly: [], differences: [], stray: ['public/staged.png'] });
  expect(report.gate).toEqual([
    { code: 'not checked', detail: 'the blocklist is not available on this host', paths: 0 },
    { code: 'rights', detail: 'no grant', paths: 2 },
  ]);
  expect(readdirSync(input.out)).toEqual(['lantern']);
  const map = JSON.parse(readFileSync(join(directory!, 'repo-moves', 'game_1.json'), 'utf8'));
  expect(map).toMatchObject({ oldRepo: 'studio/games', newRepo: 'studio/lantern' });
  expect(map.commits[input.publishedSha!]).toMatch(/^[0-9a-f]{40}$/u);
  const repo = join(directory!, 'repo');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  expect(git('rev-parse', 'main')).toBe(map.setup);
  expect(git('rev-parse', 'main^')).toBe(map.commits[input.publishedSha!]);
  expect(existsSync(join(repo, 'pinned.json'))).toBe(true);
  expect(existsSync(join(repo, 'dist'))).toBe(false);
  await expect(splitGame(input)).rejects.toThrow('exists');
});

it('stops before building when the current release has no place in the new history', async () => {
  const input = options({ publishedSha: 'f'.repeat(40) });
  await expect(splitGame(input)).rejects.toThrow('not on main or tagged');
  expect(readdirSync(input.out)).toEqual([]);
});
