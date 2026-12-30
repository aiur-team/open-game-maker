import { expect, it, vi } from 'vitest';

import { GitHubRequestError } from '../src/github-request.js';
import type { OperationContext } from '../src/ops/context.js';
import { updateAssetAllowlist } from '../src/ops/update-asset-allowlist.js';

it('commits a game decision and the corresponding allowlist change together', async () => {
  const request = vi.fn(async (route: string, _args: Record<string, unknown> = {}) => {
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
  const decision = {
    id: 't1:pack/track@1',
    state: 'allowed' as const,
    at: '2026-12-11T20:00:00.000Z',
    decidedBy: 'creator',
    note: 'Good for the menu',
    sourceCard: 'review-42',
  };
  const result = await updateAssetAllowlist(
    {
      kind: 'update_asset_allowlist',
      gameId: 'game',
      additions: [{ id: decision.id, addedBy: 'creator', note: decision.note }],
      removals: [],
      decisions: [decision],
      includeDecisions: true,
    },
    context,
  );
  expect(result).toMatchObject({ ok: true, decisions: { version: 1, assets: [decision] } });
  const tree = request.mock.calls.find(([route]) => route.includes('/git/trees'))?.[1].tree as { path: string }[];
  expect(tree.map(({ path }) => path)).toEqual([
    'games/sample/assets.allow.json',
    'games/sample/assets.decisions.json',
  ]);
});

it('keeps decision provenance and the commit unchanged on a legacy selection retry', async () => {
  const id = 't1:pack/track@1';
  const prior = {
    id,
    state: 'allowed' as const,
    at: '2026-12-10T20:00:00.000Z',
    decidedBy: 'creator',
    note: 'Good for the menu',
    sourceCard: 'review-42',
  };
  const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
    if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
    if (route.includes('/contents/')) {
      const value = String(args.path).endsWith('assets.allow.json')
        ? { version: 1, assets: [{ id, addedBy: 'creator' }] }
        : String(args.path).endsWith('assets.decisions.json')
          ? { version: 1, assets: [prior] }
          : undefined;
      if (!value) throw new GitHubRequestError('missing', 404);
      return { data: { encoding: 'base64', content: Buffer.from(JSON.stringify(value)).toString('base64') } };
    }
    throw new Error(`unexpected write ${route}`);
  });
  const context = {
    repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
    app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
  } as unknown as OperationContext;
  const result = await updateAssetAllowlist(
    {
      kind: 'update_asset_allowlist',
      gameId: 'game',
      additions: [{ id, addedBy: 'creator' }],
      removals: [],
      decisions: [{ id, state: 'allowed', at: '2026-12-11T20:00:00.000Z', decidedBy: 'creator' }],
      preserveUnchangedDecisions: true,
      includeDecisions: true,
    } as Parameters<typeof updateAssetAllowlist>[0],
    context,
  );
  expect(result).toMatchObject({ ok: true, sha: 'base', decisions: { version: 1, assets: [prior] } });
  expect(request.mock.calls.some(([route]) => route.includes('/git/trees'))).toBe(false);
});

it('reads a large decision file through its pinned Git blob', async () => {
  const records = Array.from({ length: 2100 }, (_, index) => ({
    id: `t1:pack/asset-${index}@1`,
    state: 'disliked' as const,
    at: '2026-12-10T20:00:00.000Z',
    decidedBy: 'creator',
    note: 'x'.repeat(500),
  }));
  const json = JSON.stringify({ version: 1, assets: records });
  expect(Buffer.byteLength(json)).toBeGreaterThan(1024 * 1024);
  const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
    if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
    if (route.includes('/contents/') && String(args.path).endsWith('assets.decisions.json'))
      return { data: { encoding: 'none', content: '', sha: 'a'.repeat(40) } };
    if (route.includes('/contents/')) throw new GitHubRequestError('missing', 404);
    if (route.includes('/git/blobs/'))
      return { data: { encoding: 'base64', content: Buffer.from(json).toString('base64') } };
    throw new Error(`unexpected ${route}`);
  });
  const context = {
    repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
    app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
  } as unknown as OperationContext;
  const result = await updateAssetAllowlist(
    { kind: 'update_asset_allowlist', gameId: 'game', additions: [], removals: [], includeDecisions: true },
    context,
  );
  expect(result).toMatchObject({ ok: true, sha: 'base', decisions: { version: 1, assets: records } });
  expect(request.mock.calls.some(([route]) => route.includes('/git/blobs/'))).toBe(true);
  request.mockImplementation(async (route: string, args: Record<string, unknown> = {}) => {
    if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
    if (route.includes('/contents/') && String(args.path).endsWith('assets.decisions.json'))
      return { data: { encoding: 'none', content: '', sha: 'a'.repeat(40) } };
    throw new GitHubRequestError('missing', 404);
  });
  await expect(
    updateAssetAllowlist(
      { kind: 'update_asset_allowlist', gameId: 'game', additions: [], removals: [], includeDecisions: true },
      context,
    ),
  ).rejects.toThrow('missing');
});

it('does not let an older decision undo a newer selection during a retry', async () => {
  const id = 't1:pack/track@1';
  const newer = { id, state: 'disliked' as const, at: '2026-12-11T21:00:00.000Z', decidedBy: 'creator' };
  const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
    if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
    if (route.includes('/contents/')) {
      const value = String(args.path).endsWith('assets.decisions.json')
        ? { version: 1, assets: [newer] }
        : String(args.path).endsWith('assets.pack-rules.json')
          ? { version: 1, packs: [], excluded: [id] }
          : undefined;
      if (!value) throw new GitHubRequestError('missing', 404);
      return { data: { encoding: 'base64', content: Buffer.from(JSON.stringify(value)).toString('base64') } };
    }
    throw new Error(`unexpected write ${route}`);
  });
  const context = {
    repos: { resolve: async () => ({ owner: 'owner', name: 'repo', visibility: 'private', path: 'games/sample' }) },
    app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
  } as unknown as OperationContext;
  const result = await updateAssetAllowlist(
    {
      kind: 'update_asset_allowlist',
      gameId: 'game',
      additions: [{ id, addedBy: 'creator' }],
      removals: [],
      restore: [id],
      decisions: [{ id, state: 'allowed', at: '2026-12-11T20:00:00.000Z', decidedBy: 'creator' }],
      includeDecisions: true,
      includePackRules: true,
    },
    context,
  );
  expect(result).toMatchObject({
    ok: true,
    sha: 'base',
    allowlist: { assets: [] },
    packRules: { excluded: [id] },
    decisions: { assets: [newer] },
  });
});
