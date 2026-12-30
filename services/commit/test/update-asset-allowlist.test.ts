import { describe, expect, it, vi } from 'vitest';
import { EMPTY_ASSET_SCOPE, serializeAssetAllowlist } from '@ogm/contracts';

import { updateAssetAllowlist } from '../src/ops/update-asset-allowlist.js';
import type { OperationContext } from '../src/ops/context.js';
import { GitHubRequestError } from '../src/github-request.js';
import { contextWith, fakeRequest } from './helpers.js';

describe('update asset allowlist', () => {
  it('commits a dislike alongside the removal and clears the sidecar on reapproval', async () => {
    const root = 'games/sample/';
    const files = new Map([
      [
        root + 'assets.allow.json',
        serializeAssetAllowlist({
          version: 1,
          assets: [{ id: 'one', addedBy: 'creator' }],
        }),
      ],
    ]);
    const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/')) {
        const content = files.get(String(args.path));
        if (!content) throw new GitHubRequestError('missing', 404);
        return { data: { content: Buffer.from(content).toString('base64'), encoding: 'base64' } };
      }
      if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'tree' } } };
      if (route.includes('/git/trees')) {
        for (const file of args.tree as { path: string; content: string }[]) files.set(file.path, file.content);
        return { data: { sha: 'tree2' } };
      }
      if (route.endsWith('/git/commits')) return { data: { sha: 'commit' } };
      if (route.includes('/git/refs/')) return { data: {} };
      throw new Error(`unexpected ${route}`);
    });
    const context = {
      repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
      gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    } as unknown as OperationContext;
    const op = {
      kind: 'update_asset_allowlist' as const,
      gameId: 'game',
      additions: [],
      removals: [],
      includeDislikes: true,
    };
    const dislike = { id: 'one', at: '2026-12-11T00:00:00Z', note: 'Too big', source: 'Game assets' };
    expect(await updateAssetAllowlist({ ...op, dislikes: [dislike] }, context)).toMatchObject({
      allowlist: { assets: [] },
      dislikes: [dislike],
    });
    expect(await updateAssetAllowlist(op, context)).toMatchObject({ dislikes: [dislike] });
    expect(
      await updateAssetAllowlist({ ...op, additions: [{ id: 'one', addedBy: 'creator' }] }, context),
    ).toMatchObject({
      allowlist: { assets: [{ id: 'one' }] },
      dislikes: [],
    });
    expect(files.has(root + 'assets.pack-rules.json')).toBe(false);

    await updateAssetAllowlist({ ...op, dislikes: [dislike], exclusions: ['one'] }, context);
    request.mockClear();
    const staleApproval = { id: 'one', state: 'allowed' as const, at: '2026-12-10T00:00:00Z', decidedBy: 'editor' };
    const approve = { ...op, additions: [{ id: 'one', addedBy: 'editor' }], restore: ['one'], includePackRules: true };
    expect(await updateAssetAllowlist({ ...approve, decisions: [staleApproval] }, context)).toMatchObject({
      sha: 'base',
      allowlist: { assets: [] },
      dislikes: [dislike],
      packRules: { excluded: ['one'] },
    });
    expect(request.mock.calls.some(([route]) => route.includes('/git/trees'))).toBe(false);

    const explicit = { ...staleApproval, state: 'disliked' as const, at: '2026-12-12T00:00:00Z', note: dislike.note };
    const fromBrowser = { ...dislike, at: explicit.at };
    expect(
      await updateAssetAllowlist(
        { ...op, dislikes: [fromBrowser], decisions: [explicit], includeDecisions: true },
        context,
      ),
    ).toMatchObject({ dislikes: [fromBrowser], decisions: { assets: [explicit] } });
    const writes = request.mock.calls.find(([route]) => route.includes('/git/trees'))?.[1].tree as { path: string }[];
    expect(writes.map(({ path }) => path)).toEqual([root + 'assets.dislikes.json', root + 'assets.decisions.json']);
    const restore = { ...op, restore: ['one'], includePackRules: true, includeDecisions: true };
    const staleReset = { ...staleApproval, state: 'not-yet' as const };
    expect(await updateAssetAllowlist({ ...restore, decisions: [staleReset] }, context)).toMatchObject({
      sha: 'base',
      dislikes: [fromBrowser],
      decisions: { assets: [explicit] },
      packRules: { excluded: ['one'] },
    });
    const reset = { ...staleReset, at: '2026-12-12T00:00:30Z' };
    expect(await updateAssetAllowlist({ ...restore, decisions: [reset] }, context)).toMatchObject({
      allowlist: { assets: [] },
      dislikes: [],
      decisions: { assets: [reset] },
      packRules: { excluded: [] },
    });

    const freshApproval = { ...staleApproval, at: '2026-12-12T00:01:00Z' };
    expect(await updateAssetAllowlist({ ...approve, decisions: [freshApproval] }, context)).toMatchObject({
      allowlist: { assets: [{ id: 'one' }] },
      dislikes: [],
      packRules: { excluded: [] },
    });
    const canonicalDislike = { ...explicit, at: '2026-12-12T00:02:00Z' };
    await updateAssetAllowlist({ ...op, decisions: [canonicalDislike], removals: ['one'] }, context);
    expect(await updateAssetAllowlist(op, context)).toMatchObject({
      dislikes: [{ id: 'one', at: '2026-12-12T00:02:00.000Z', source: 'Asset decision', note: dislike.note }],
    });
  });

  it('keeps legacy commit responses unchanged unless pack rules are requested', async () => {
    const rules = { version: 1, packs: [{ id: 'atlas', addedBy: 'creator' }], excluded: [] };
    const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/'))
        return {
          data: {
            encoding: 'base64',
            content: Buffer.from(
              JSON.stringify(args.path === 'games/sample/assets.pack-rules.json' ? rules : { version: 1, assets: [] }),
            ).toString('base64'),
          },
        };
      throw new Error(`unexpected ${route}`);
    });
    const context = {
      repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    } as unknown as OperationContext;
    const op = { kind: 'update_asset_allowlist' as const, gameId: 'game', additions: [], removals: [] };
    expect(await updateAssetAllowlist(op, context)).toEqual({
      ok: true,
      sha: 'base',
      allowlist: { version: 1, assets: [] },
    });
    expect(await updateAssetAllowlist({ ...op, includePackRules: true }, context)).toMatchObject({ packRules: rules });
  });
  it('does not discard a pack-rule-only change as a no-op', async () => {
    const request = vi.fn(async (route: string) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/')) throw new GitHubRequestError('missing', 404);
      if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'tree' } } };
      if (route.includes('/git/trees')) return { data: { sha: 'tree2' } };
      if (route.endsWith('/git/commits')) return { data: { sha: 'commit' } };
      if (route.includes('/git/refs/')) return { data: {} };
      throw new Error(`unexpected ${route}`);
    });
    const context = {
      repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
      gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    } as unknown as OperationContext;
    const pack = { id: 'atlas', addedBy: 'creator' };
    const result = await updateAssetAllowlist(
      {
        kind: 'update_asset_allowlist',
        gameId: 'game',
        additions: [],
        removals: [],
        packAdditions: [pack],
        exclusions: ['atlas/one'],
        includePackRules: true,
      },
      context,
    );
    expect(result).toMatchObject({
      ok: true,
      allowlist: { assets: [] },
      packRules: { packs: [pack], excluded: ['atlas/one'] },
    });
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('/git/trees'),
      expect.objectContaining({ tree: [expect.objectContaining({ path: 'games/sample/assets.pack-rules.json' })] }),
    );
  });
  it('writes only the game asset scope and returns it when asked', async () => {
    const stored = { ...EMPTY_ASSET_SCOPE, include: { ...EMPTY_ASSET_SCOPE.include, artists: ['kaykit'] } };
    const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/')) {
        if (args.path !== 'games/sample/assets.scope.json') throw new GitHubRequestError('missing', 404);
        return { data: { encoding: 'base64', content: Buffer.from(JSON.stringify(stored)).toString('base64') } };
      }
      if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'tree' } } };
      if (route.includes('/git/trees')) return { data: { sha: 'tree2' } };
      if (route.endsWith('/git/commits')) return { data: { sha: 'commit' } };
      if (route.includes('/git/refs/')) return { data: {} };
      throw new Error(`unexpected ${route}`);
    });
    const context = {
      repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
      gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    } as unknown as OperationContext;
    const op = { kind: 'update_asset_allowlist' as const, gameId: 'game', additions: [], removals: [] };
    expect(await updateAssetAllowlist({ ...op, includeScope: true }, context)).toMatchObject({ scope: stored });
    const scope = {
      ...EMPTY_ASSET_SCOPE,
      include: { ...EMPTY_ASSET_SCOPE.include, artists: ['kenney'] },
      exclude: { ...EMPTY_ASSET_SCOPE.exclude, packs: ['kenney-tiny-dungeon'] },
    };
    expect(await updateAssetAllowlist({ ...op, scope, includeScope: true }, context)).toMatchObject({
      ok: true,
      sha: 'commit',
      scope,
    });
    const tree = request.mock.calls.find(([route]) => route.includes('/git/trees'))?.[1].tree as {
      path: string;
      content: string;
    }[];
    expect(tree.map(({ path }) => path)).toEqual(['games/sample/assets.scope.json']);
    expect(JSON.parse(tree[0]!.content)).toEqual(scope);
  });
  it('does not write a tree when the boundary gate denies the change', async () => {
    const request = vi.fn(async (route: string) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/')) throw new GitHubRequestError('missing', 404);
      throw new Error(`unexpected write ${route}`);
    });
    const context = {
      repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
      gate: { evaluate: async () => ({ allowed: false, reasons: [{ code: 'secret', detail: 'blocked' }] }) },
    } as unknown as OperationContext;
    const result = await updateAssetAllowlist(
      {
        kind: 'update_asset_allowlist',
        gameId: 'game',
        additions: [{ id: 'asset-a', addedBy: 'creator' }],
        removals: [],
      },
      context,
    );
    expect(result.ok).toBe(false);
    expect(request.mock.calls.every(([route]) => route.startsWith('GET '))).toBe(true);
  });

  it('commits only the game allowlist and returns its shared shape', async () => {
    const calls: Array<{ route: string; args: Record<string, unknown> }> = [];
    const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
      calls.push({ route, args });
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/')) throw new GitHubRequestError('missing', 404);
      if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'old-tree' } } };
      if (route.includes('/git/trees')) return { data: { sha: 'new-tree' } };
      if (route.endsWith('/git/commits')) return { data: { sha: 'new-commit' } };
      if (route.includes('/git/refs/')) return { data: {} };
      throw new Error(`unexpected request ${route}`);
    });
    const gate = vi.fn(async () => ({ allowed: true, reasons: [] }));
    const context = {
      repos: {
        resolve: async () => ({
          owner: 'owner',
          name: 'repo',
          visibility: 'private',
          path: 'games/sample',
          slug: 'sample',
        }),
      },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
      gate: { evaluate: gate },
    } as unknown as OperationContext;
    const entry = { id: 'asset-a', addedBy: 'creator' };
    const result = await updateAssetAllowlist(
      { kind: 'update_asset_allowlist', gameId: 'game', additions: [entry], removals: [] },
      context,
    );
    expect(result).toEqual({ ok: true, sha: 'new-commit', allowlist: { version: 1, assets: [entry] } });
    expect(gate).toHaveBeenCalledWith(
      expect.objectContaining({
        gamePath: 'games/sample',
        files: [
          { path: 'games/sample/assets.allow.json', content: serializeAssetAllowlist({ version: 1, assets: [entry] }) },
        ],
      }),
    );
    expect(calls.find((call) => call.route.includes('/git/trees'))?.args.tree).toEqual([
      expect.objectContaining({
        path: 'games/sample/assets.allow.json',
        content: serializeAssetAllowlist({ version: 1, assets: [entry] }),
      }),
    ]);
  });

  it('re-reads a concurrent update after a non-fast-forward', async () => {
    let attempt = 0;
    const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: attempt === 0 ? 'base' : 'moved' } } };
      if (route.includes('/contents/')) {
        if (args.path !== 'games/sample/assets.allow.json') throw new GitHubRequestError('missing', 404);
        if (attempt === 0) throw new GitHubRequestError('missing', 404);
        return {
          data: {
            encoding: 'base64',
            content: Buffer.from(
              serializeAssetAllowlist({ version: 1, assets: [{ id: 'other', addedBy: 'creator' }] }),
            ).toString('base64'),
          },
        };
      }
      if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'old-tree' } } };
      if (route.includes('/git/trees')) return { data: { sha: 'new-tree' } };
      if (route.endsWith('/git/commits')) return { data: { sha: 'new-commit' } };
      if (route.includes('/git/refs/')) {
        if (attempt++ === 0) throw new GitHubRequestError('not a fast forward', 422);
        return { data: {} };
      }
      throw new Error(`unexpected request ${route}`);
    });
    const context = {
      repos: {
        resolve: async () => ({
          owner: 'owner',
          name: 'repo',
          visibility: 'private',
          path: 'games/sample',
          slug: 'sample',
        }),
      },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
      gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    } as unknown as OperationContext;
    const result = await updateAssetAllowlist(
      { kind: 'update_asset_allowlist', gameId: 'game', additions: [{ id: 'mine', addedBy: 'agent' }], removals: [] },
      context,
    );
    expect(result).toEqual({
      ok: true,
      sha: 'new-commit',
      allowlist: {
        version: 1,
        assets: [
          { id: 'mine', addedBy: 'agent' },
          { id: 'other', addedBy: 'creator' },
        ],
      },
    });
  });

  it('does not create a second commit when the asset is already present', async () => {
    const entry = { id: 'asset-a', addedBy: 'creator' };
    const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
      if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
      if (route.includes('/contents/') && args.path !== 'games/sample/assets.allow.json')
        throw new GitHubRequestError('missing', 404);
      if (route.includes('/contents/'))
        return {
          data: {
            encoding: 'base64',
            content: Buffer.from(serializeAssetAllowlist({ version: 1, assets: [entry] })).toString('base64'),
          },
        };
      throw new Error(`unexpected write ${route}`);
    });
    const context = {
      repos: {
        resolve: async () => ({
          owner: 'owner',
          name: 'repo',
          visibility: 'private',
          path: 'games/sample',
          slug: 'sample',
        }),
      },
      app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    } as unknown as OperationContext;
    const result = await updateAssetAllowlist(
      { kind: 'update_asset_allowlist', gameId: 'game', additions: [entry], removals: [] },
      context,
    );
    expect(result).toEqual({ ok: true, sha: 'base', allowlist: { version: 1, assets: [entry] } });
    expect(request.mock.calls.every(([route]) => route.startsWith('GET '))).toBe(true);
  });

  const stored = { version: 1, assets: [{ id: 'one', addedBy: 'creator' }] };
  /** A game's repository: the text of its files, by commit and path. */
  const repositoryOf = (path: string, commits: Record<string, Record<string, unknown>>) => {
    const written: string[] = [];
    const { request } = fakeRequest(({ route, parameters }) => {
      if (route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main-sha' } };
      if (route.endsWith('/contents/{path}')) {
        const content = commits[String(parameters.ref)]?.[String(parameters.path)];
        if (content === undefined) throw new GitHubRequestError('missing', 404);
        return { encoding: 'base64', content: Buffer.from(JSON.stringify(content)).toString('base64') };
      }
      if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (route.endsWith('/git/trees')) {
        written.push(...(parameters.tree as { path: string }[]).map((file) => file.path));
        return { sha: 'next-tree' };
      }
      return { sha: 'next-sha' };
    });
    const repository = { owner: 'alice', name: 'castle', visibility: 'private' as const, path, slug: 'castle' };
    return { written, context: contextWith(request, {}, repository) };
  };
  const none = { kind: 'update_asset_allowlist' as const, gameId: 'game', additions: [], removals: [] };

  it.each([
    ['its own repository', 'assets.allow.json', {}],
    ['an imported game’s repository', 'ogm/assets.allow.json', { 'ogm/gm.manifest.json': {} }],
  ])('keeps the choices of a game in %s, whatever the game is called', async (_, path, files) => {
    const { written, context } = repositoryOf('', { 'main-sha': { ...files, [path]: stored } });
    expect(await updateAssetAllowlist(none, context)).toMatchObject({ ok: true, allowlist: stored });
    const added = await updateAssetAllowlist({ ...none, additions: [{ id: 'two', addedBy: 'creator' }] }, context);
    expect(added).toMatchObject({ ok: true, sha: 'next-sha' });
    expect(written).toEqual([path]);
  });

  it('reads the choices of an earlier commit, and never changes them there', async () => {
    const path = 'games/castle/assets.allow.json';
    const { written, context } = repositoryOf('games/castle', { 'main-sha': {}, 'first-sha': { [path]: stored } });
    expect(await updateAssetAllowlist(none, context)).toMatchObject({ allowlist: { assets: [] } });
    const first = { ...none, at: 'first-sha' };
    expect(await updateAssetAllowlist(first, context)).toMatchObject({ sha: 'first-sha', allowlist: stored });
    const change = { ...first, additions: [{ id: 'two', addedBy: 'creator' }] };
    expect(await updateAssetAllowlist(change, context)).toMatchObject({ ok: false });
    expect(written).toEqual([]);
  });
});
