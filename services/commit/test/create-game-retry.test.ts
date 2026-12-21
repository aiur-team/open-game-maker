import { describe, expect, it } from 'vitest';

import { GitHubRequestError } from '../src/github-request.js';
import { createGame } from '../src/ops/create-game.js';
import { contextWith, fakeRequest } from './helpers.js';

function existingFolder(creationNotes: string | null, message = 'Game-Folder: games/castle-game') {
  return fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main-1' } };
    if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'base-tree' } };
    if (route.endsWith('/git/trees/{tree_sha}')) {
      return {
        truncated: false,
        tree: [{ path: 'games/castle-game/AGENTS.md', mode: '100644', type: 'blob', sha: 'notes', size: 20 }],
      };
    }
    if (route === 'GET /repos/{owner}/{repo}/commits') return [{ sha: 'merge-9', commit: { message } }];
    if (route.endsWith('/contents/{path}')) {
      expect(parameters.ref).toBe('merge-9');
      if (creationNotes === null) throw new GitHubRequestError('not found', 404);
      return { encoding: 'base64', content: Buffer.from(creationNotes).toString('base64') };
    }
    throw new Error(`unexpected route ${route}`);
  });
}

const op = {
  kind: 'create_game',
  gameId: 'game-1',
  slug: 'castle-game',
  templateRef: 'game-2d@1',
  visibility: 'private',
} as const;

describe('existing game folder ownership', () => {
  it('reports the original merge when a retry proves this game created the folder', async () => {
    const { request, calls } = existingFolder('# game-1: notes for coding agents\n');
    await expect(createGame(op, contextWith(request))).resolves.toEqual({ ok: true, sha: 'merge-9' });
    expect(calls.find(({ route }) => route === 'GET /repos/{owner}/{repo}/commits')?.parameters).toMatchObject({
      path: 'games/castle-game',
    });
    expect(calls.find(({ route }) => route.endsWith('/contents/{path}'))?.parameters).toMatchObject({
      path: 'games/castle-game/AGENTS.md',
      ref: 'merge-9',
    });
    expect(calls.every(({ route }) => route.startsWith('GET '))).toBe(true);
  });

  it.each(['# another-game: notes for coding agents\n', null])(
    'refuses unverified creation notes %s',
    async (notes) => {
      const { request, calls } = existingFolder(notes);
      await expect(createGame(op, contextWith(request))).resolves.toMatchObject({
        ok: false,
        verdict: { reasons: [{ code: 'denylist' }] },
      });
      expect(calls.every(({ route }) => route.startsWith('GET '))).toBe(true);
    },
  );

  it('requires an exact folder marker line', async () => {
    const { request, calls } = existingFolder(
      '# game-1: notes for coding agents\n',
      'Game-Folder: games/castle-game-2',
    );
    await expect(createGame(op, contextWith(request))).resolves.toMatchObject({ ok: false });
    expect(calls.some(({ route }) => route.endsWith('/contents/{path}'))).toBe(false);
  });

  it('preserves retries of the built-in default template using its original README identity', async () => {
    const { request, calls } = existingFolder('# game-1\n');
    await expect(createGame({ ...op, templateRef: 'default' }, contextWith(request))).resolves.toEqual({
      ok: true,
      sha: 'merge-9',
    });
    expect(calls.find(({ route }) => route.endsWith('/contents/{path}'))?.parameters.path).toBe(
      'games/castle-game/README.md',
    );
  });

  it('preserves fork retries whose files retain the source game identity', async () => {
    const { request, calls } = existingFolder(null);
    const fork = { ...op, from: { gameId: 'source-game', sha: 'source-commit' } };
    await expect(createGame(fork, contextWith(request))).resolves.toEqual({ ok: true, sha: 'merge-9' });
    expect(calls.some(({ route }) => route.endsWith('/contents/{path}'))).toBe(false);
    const other = existingFolder(null, 'Game-Folder: games/castle-game-2');
    await expect(createGame(fork, contextWith(other.request))).resolves.toMatchObject({ ok: false });
  });
});
