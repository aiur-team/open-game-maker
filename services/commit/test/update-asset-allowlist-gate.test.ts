import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { BoundaryApi } from '../src/boundary/api-client.js';
import { parseBlocklist, type BlocklistLoader } from '../src/boundary/blocklist.js';
import { GitHubRequestError } from '../src/github-request.js';
import { updateAssetAllowlist } from '../src/ops/update-asset-allowlist.js';
import { RealBoundaryGate } from '../src/publish-gate/gate.js';
import { contextWith, fakeRequest } from './helpers.js';
import { encoded } from './publish-gate/tree-fixture.js';

const api: BoundaryApi = {
  async activeRepositories() {
    return [];
  },
  async piiTerms() {
    return [];
  },
};
const blocklist: BlocklistLoader = {
  async load() {
    return new Set<string>();
  },
};

/** A monorepo game checked by the real publish gate. */
function gameRepository(extra: Record<string, string> = {}, listed = blocklist) {
  const files = new Map<string, string>([
    ['games/castle-game/assets.lock.json', JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] })],
    ...Object.entries(extra),
  ]);
  const { request, calls } = fakeRequest((call) => {
    const route = call.route;
    if (route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main-sha' } };
    if (route.endsWith('/contents/{path}')) {
      const content = files.get(String(call.parameters.path));
      if (content === undefined) throw new GitHubRequestError('missing', 404);
      return encoded(content);
    }
    if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree-sha' } };
    if (route.endsWith('/git/trees')) {
      for (const file of call.parameters.tree as { path: string; content: string }[])
        files.set(file.path, file.content);
      return { sha: 'next-tree' };
    }
    if (route.endsWith('/git/commits')) return { sha: 'next-sha' };
    if (route.endsWith('/git/refs/{ref}')) return {};
    throw new Error(`unexpected route ${route}`);
  });
  const context = contextWith(request);
  context.gate = new RealBoundaryGate({ app: context.app, api, blocklist: listed });
  return { context, files, calls };
}

describe('update asset allowlist through the publish gate', () => {
  it('saves a thumbs up and a thumbs down with a note for a game', async () => {
    const { context, files } = gameRepository();
    const at = '2026-12-20T00:00:00.000Z';
    const liked = await updateAssetAllowlist(
      {
        kind: 'update_asset_allowlist',
        gameId: 'game-1',
        additions: [{ id: 'kenney/barrel', addedBy: 'creator' }],
        removals: [],
        restore: ['kenney/barrel'],
        decisions: [{ id: 'kenney/barrel', state: 'allowed', at, decidedBy: 'creator' }],
        preserveUnchangedDecisions: true,
      },
      context,
    );
    expect(liked).toMatchObject({ ok: true, sha: 'next-sha' });

    const disliked = await updateAssetAllowlist(
      {
        kind: 'update_asset_allowlist',
        gameId: 'game-1',
        additions: [],
        removals: [],
        dislikes: [{ id: 'kenney/crate', at, source: 'Chat', note: 'Too shiny' }],
        decisions: [{ id: 'kenney/crate', at, state: 'disliked', decidedBy: 'creator', note: 'Too shiny' }],
      },
      context,
    );
    expect(disliked).toMatchObject({ ok: true, sha: 'next-sha' });
    expect(JSON.parse(files.get('games/castle-game/assets.allow.json')!)).toMatchObject({
      assets: [{ id: 'kenney/barrel' }],
    });
    expect(files.get('games/castle-game/assets.decisions.json')).toContain('Too shiny');
  });

  describe('with a protected file that is the same as what is saved (#4507)', () => {
    const at = '2026-12-20T00:00:00.000Z';
    const path = 'games/castle-game/assets.dislikes.json';
    const dislike = (id: string) => ({ id, at, source: 'Chat' });
    const saved = (ids: string[]) => `${JSON.stringify(ids.map(dislike), null, 2)}\n`;
    const takeBack = (protectedFile: string, ids: string[]) => {
      const hash = createHash('sha256').update(protectedFile).digest('hex');
      const list: BlocklistLoader = { load: async () => parseBlocklist(`${hash}  3  pack/file\n`) };
      const game = gameRepository({ [path]: saved(ids) }, list);
      const op = {
        ...{ kind: 'update_asset_allowlist' as const, gameId: 'game-1', additions: [], removals: [] },
        restore: ['kenney/crate'],
      };
      return { ...game, result: updateAssetAllowlist(op, game.context) };
    };

    it('takes back the only thumbs down', async () => {
      const { result, files } = takeBack('[]\n', ['kenney/crate']);
      expect(await result).toMatchObject({ ok: true, sha: 'next-sha' });
      expect(files.get(path)).toBe('[]\n');
    });

    it('still refuses any other protected file', async () => {
      const { result } = takeBack(saved(['kenney/barrel']), ['kenney/barrel', 'kenney/crate']);
      expect(await result).toMatchObject({
        ok: false,
        verdict: { allowed: false, reasons: [expect.objectContaining({ code: 'denylist', path })] },
      });
    });
  });

  it('still refuses a secret in the selection files', async () => {
    const { context } = gameRepository();
    const result = await updateAssetAllowlist(
      {
        kind: 'update_asset_allowlist',
        gameId: 'game-1',
        additions: [],
        removals: [],
        dislikes: [
          {
            id: 'kenney/crate',
            at: '2026-12-20T00:00:00.000Z',
            source: 'Chat',
            note: 'ghp_abcdefghijklmnopqrstuvwxyz123456',
          },
        ],
      },
      context,
    );
    expect(result).toMatchObject({
      ok: false,
      verdict: { allowed: false, reasons: [expect.objectContaining({ code: 'secret' })] },
    });
  });
});
