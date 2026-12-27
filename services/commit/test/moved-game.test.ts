import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { readRepoMove, repoMovesDirectory } from '@ogm/game-repo-template/release-commit-map';
import { afterEach, expect, it } from 'vitest';

import type { GateInput } from '../src/gate.js';
import type { OperationContext } from '../src/ops/context.js';
import { executeOperation } from '../src/ops/registry.js';
import type { CommitResult, GameRepository } from '../src/types.js';
import { gitRepository, type GitRepository } from './git-github.js';

/*
 * A game that moved from a shared repository to its own, in two real git repositories. The database still holds the
 * shared repository's commit ids for everything released before the move.
 */

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const temp = () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-moved-game-'));
  roots.push(root);
  return root;
};

const design = (speed: number) =>
  `${JSON.stringify({ schemaVersion: 1, globals: { speed: { value: speed } }, entities: {} }, null, 2)}\n`;

function repository() {
  const directory = temp();
  const repo = gitRepository(directory);
  repo.git(['init', '-q', '-b', 'main']);
  const commit = (message: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), content);
    }
    repo.git(['add', '--all']);
    repo.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', message]);
    return repo.git(['rev-parse', 'HEAD']);
  };
  return { ...repo, commit };
}

const files = (repo: GitRepository, sha: string) => {
  const lines = repo.git(['ls-tree', '-r', '--name-only', sha]).split('\n');
  return Object.fromEntries(lines.map((path) => [path, repo.git(['show', `${sha}:${path}`])]));
};

const main = (repo: GitRepository) => repo.git(['rev-parse', 'refs/heads/main']);

function moved(options: { map?: (commits: Record<string, string>) => object; registeredAt?: string } = {}) {
  const first = { 'game.js': 'one', 'old.js': 'gone later', 'package.json': 'shared', 'design/design.json': design(1) };
  const second = { 'game.js': 'two', 'design/design.json': design(2) };
  const inShared = (own: Record<string, string>) =>
    Object.fromEntries(Object.entries(own).map(([path, content]) => [`games/lantern/${path}`, content]));

  const shared = repository();
  const v1 = shared.commit('Add the lantern game', { ...inShared(first), 'games/secret/plan.txt': 'not yours' });
  shared.git(['rm', '-q', 'games/lantern/old.js']);
  const v2 = shared.commit('Fix the gate', inShared(second));

  const own = repository();
  const newV1 = own.commit('Add the lantern game', first);
  own.git(['rm', '-q', 'old.js']);
  const newV2 = own.commit('Fix the gate', second);
  const setup = own.commit('Set up lantern as its own repository', {
    'package.json': 'standalone',
    'pnpm-lock.yaml': 'lock',
    'vendor/core.json': 'core 1',
  });
  /* Later core updates add files under vendor/. */
  const head = own.commit('Update core', { 'vendor/core/2/core.tgz': 'core 2', 'package.json': 'standalone 2' });

  const home = temp();
  const commits = { [v1]: newV1, [v2]: newV2 };
  mkdirSync(repoMovesDirectory(home), { recursive: true });
  const map = { oldRepo: 'studio/games', newRepo: 'studio/lantern', commits, setup, ...options.map?.(commits) };
  writeFileSync(join(repoMovesDirectory(home), 'g_lantern.json'), JSON.stringify(map));

  const repositories: Record<string, GitRepository> = { games: shared, lantern: own };
  const at = (name: string, path: string, slug: string): GameRepository => ({
    ...{ owner: 'studio', name, visibility: 'private', path, slug },
  });
  const registered = options.registeredAt ?? 'lantern';
  const games: Record<string, GameRepository> = {
    g_lantern: at(registered, registered === 'games' ? 'games/lantern' : '', 'lantern'),
    g_copy: at('games', 'games/copy', 'copy'),
  };
  const reads: string[] = [];
  const gated: GateInput[] = [];
  const context: OperationContext = {
    app: {
      forOwner: async () => ({
        accountType: 'User',
        request: async (route, parameters = {}) => {
          reads.push(String(parameters.repo));
          return repositories[String(parameters.repo)]!.request(route, parameters);
        },
      }),
      identity: async () => ({ name: 'Bot', email: 'bot@example.invalid' }),
    },
    gate: {
      evaluate: async (input) => {
        gated.push(input);
        return { allowed: true, reasons: [] };
      },
    },
    repos: { resolve: async (gameId) => games[gameId]! },
    repoMove: (gameId, repo) => readRepoMove(home, gameId, repo),
    templates: { render: async () => Promise.reject(new Error('not used')) },
    builderBotLogin: 'bot',
    platformIssueRepo: { owner: 'studio', name: 'platform' },
  };
  const run = (op: Parameters<typeof executeOperation>[0]) => executeOperation(op, context);
  return { shared, own, v1, v2, newV1, newV2, setup, head, run, reads, gated, context };
}

const sha = (result: CommitResult) => {
  if (!result.ok) throw new Error(JSON.stringify(result.verdict));
  return result.sha;
};
const reason = (result: CommitResult) => (result.ok ? '' : result.verdict.reasons[0]!.detail);

const save = (base: string, speed: number) =>
  ({
    kind: 'fold_design',
    gameId: 'g_lantern',
    base,
    files: [{ path: 'design/design.json', content: design(speed) }],
  }) as const;

it('saves editor changes to a build from before the move on the new main, and releases them', async () => {
  const game = moved();
  const saved = sha(await game.run(save(game.v2, 9)));
  expect(main(game.own)).toBe(saved);
  expect(game.own.git(['rev-parse', `${saved}^`])).toBe(game.head);
  expect(files(game.own, saved)).toEqual({
    ...files(game.own, game.head),
    'design/design.json': design(9).trim(),
  });
  const release = { kind: 'release', gameId: 'g_lantern', sha: saved, semver: '1.2.0', changelog: 'Faster' } as const;
  sha(await game.run(release));
  expect(game.own.git(['rev-parse', 'lantern/v1.2.0^{commit}'])).toBe(saved);
  /* The next save starts from a commit of the new repository, which the map does not list. */
  const again = sha(await game.run(save(saved, 10)));
  expect(game.own.git(['rev-parse', `${again}^`])).toBe(saved);
});

it('finds its own save again when the first answer was lost', async () => {
  const game = moved();
  const saved = sha(await game.run(save(game.v2, 9)));
  expect(sha(await game.run(save(game.v2, 9)))).toBe(saved);
  expect(main(game.own)).toBe(saved);
});

it('saves when only the repository around the game changed after the build', async () => {
  const game = moved();
  const next = game.own.commit('Write down a decision', {
    'docs/lantern/decisions.json': '[]',
    '.github/ci.yml': 'ci',
  });
  const saved = sha(await game.run(save(game.v2, 9)));
  expect(game.own.git(['rev-parse', `${saved}^`])).toBe(next);
});

it('refuses a save when the game itself changed after the build', async () => {
  const game = moved();
  const next = game.own.commit('Add rain', { 'game.js': 'three' });
  expect(reason(await game.run(save(game.v2, 9)))).toBe('game changed since the build');
  expect(main(game.own)).toBe(next);
});

it('restores an old release with its exact files and leaves the repository around the game alone', async () => {
  const game = moved();
  const head = game.own.commit('Add rain', {
    'rain.js': 'new',
    'docs/lantern/decisions.json': '[]',
    '.github/ci.yml': 'ci',
  });
  const restored = sha(
    await game.run({ kind: 'restore_game', gameId: 'g_lantern', sha: game.v1, hostFileGrants: true }),
  );
  expect(files(game.own, restored)).toEqual({
    'game.js': 'one',
    'old.js': 'gone later',
    'design/design.json': design(1).trim(),
    'package.json': 'standalone 2',
    'pnpm-lock.yaml': 'lock',
    'vendor/core.json': 'core 1',
    'vendor/core/2/core.tgz': 'core 2',
    'docs/lantern/decisions.json': '[]',
    '.github/ci.yml': 'ci',
  });
  expect(game.own.git(['rev-parse', `${restored}^`])).toBe(head);
  expect(game.gated).toMatchObject([{ kind: 'restore_game', sha: restored, hostFileGrants: true }]);
});

it('leaves main alone when the check refuses the restored files', async () => {
  const game = moved();
  const refused = { allowed: false, reasons: [{ code: 'rights' as const, detail: 'no grant' }] };
  game.context.gate = { evaluate: async () => refused };
  expect(reason(await game.run({ kind: 'restore_game', gameId: 'g_lantern', sha: game.v1 }))).toBe('no grant');
  expect(main(game.own)).toBe(game.head);
});

it('restores a release from after the move with all of its files', async () => {
  const game = moved();
  game.own.commit('Update core again', { 'package.json': 'standalone 3', 'vendor/core/3/core.tgz': 'core 3' });
  const restored = sha(await game.run({ kind: 'restore_game', gameId: 'g_lantern', sha: game.head }));
  expect(files(game.own, restored)).toEqual(files(game.own, game.head));
});

it('releases a build from before the move that has no editor changes', async () => {
  const game = moved();
  sha(await game.run({ kind: 'release', gameId: 'g_lantern', sha: game.v2, semver: '1.1.0', changelog: 'Gate' }));
  expect(game.own.git(['rev-parse', 'lantern/v1.1.0^{commit}'])).toBe(game.newV2);
});

it('copies a release from before the move out of the new repository, without its standalone files', async () => {
  const game = moved();
  const copied = sha(
    await game.run({
      kind: 'create_game',
      gameId: 'g_copy',
      slug: 'copy',
      templateRef: 'default',
      visibility: 'private',
      from: { gameId: 'g_lantern', sha: game.v1 },
    }),
  );
  const copy = Object.entries(files(game.shared, copied)).filter(([path]) => path.startsWith('games/copy/'));
  expect(Object.fromEntries(copy)).toEqual({
    'games/copy/game.js': 'one',
    'games/copy/old.js': 'gone later',
    'games/copy/package.json': 'shared',
    'games/copy/design/design.json': design(1).trim(),
  });
});

it('stops when a released commit is missing from the map and says what to do', async () => {
  const game = moved({ map: () => ({ commits: {} }) });
  const ops = [
    save(game.v2, 9),
    { kind: 'restore_game', gameId: 'g_lantern', sha: game.v1 },
    { kind: 'release', gameId: 'g_lantern', sha: game.v2, semver: '1.1.0', changelog: 'Gate' },
  ] as const;
  for (const op of ops) {
    const detail = reason(await game.run(op));
    expect(detail).toContain('is not in ~/.config/ogm/repo-moves/g_lantern.json');
    expect(detail).toContain('write the map again with `gm games split`');
  }
  expect(main(game.own)).toBe(game.head);
  /* Whoever copies a game may not know its repositories, so the message stays in the service's audit log. */
  const copy = { kind: 'create_game', gameId: 'g_copy', slug: 'copy', templateRef: 'default' } as const;
  const from = { gameId: 'g_lantern', sha: game.v1 };
  await expect(game.run({ ...copy, visibility: 'private', from })).rejects.toThrow('is not in ~/.config');
});

it('never opens the old repository: an entry that names one of its commits is refused', async () => {
  const game = moved({
    map: (commits) => ({ commits: Object.fromEntries(Object.keys(commits).map((id) => [id, id])) }),
  });
  const result = await game.run({ kind: 'restore_game', gameId: 'g_lantern', sha: game.v1 });
  expect(reason(result)).toContain('which studio/lantern does not have. Correct the map.');
  expect(new Set(game.reads)).toEqual(new Set(['lantern']));
  expect(main(game.own)).toBe(game.head);
});

it('ignores the map while the game is registered at its old repository', async () => {
  const game = moved({ registeredAt: 'games' });
  const restored = sha(await game.run({ kind: 'restore_game', gameId: 'g_lantern', sha: game.v1 }));
  const all = files(game.shared, restored);
  expect(all['games/lantern/game.js']).toBe('one');
  expect(all['games/secret/plan.txt']).toBe('not yours');
  expect(new Set(game.reads)).toEqual(new Set(['games']));
});
