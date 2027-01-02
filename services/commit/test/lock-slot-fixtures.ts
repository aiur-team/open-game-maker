import { vi } from 'vitest';
import type { AssetsLock, LockEntry } from '@ogm/contracts';

import { GitHubRequestError } from '../src/github-request.js';
import type { OperationContext } from '../src/ops/context.js';

export const TRACK = 't1:kenney-music-loops/loops/night-patrol@1.1';
export const HERO = 't1:kaykit-adventurers/character-knight@1.0';

const credit = {
  pack: 'kenney-music-loops',
  title: 'Music Loops (Kenney)',
  licenseSource: 'License.txt',
  attribution: 'none required',
  source: { label: 'kenney' },
};

export function entry(id: string, overrides: Partial<LockEntry> = {}): LockEntry {
  return {
    id,
    path: 'Loops/night-patrol.ogg',
    sha256: 'a'.repeat(64),
    source: 'library',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    credit,
    added: '2026-12-11',
    ...overrides,
  };
}

export const lock: AssetsLock = {
  version: 1,
  minor: 1,
  family: 'chunky-low-poly',
  pov: 'iso',
  assets: [entry(HERO, { credit: { ...credit, pack: 'kaykit-adventurers', title: 'Adventurers' } })],
};

export function setup(
  files: Record<string, unknown>,
  options: { visibility?: 'private' | 'public'; verdict?: boolean; path?: string } = {},
) {
  const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
    if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
    if (route.includes('/contents/')) {
      const value = files[args.path as string];
      if (value === undefined) throw new GitHubRequestError('missing', 404);
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      return { data: { encoding: 'base64', content: Buffer.from(text).toString('base64') } };
    }
    if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'tree' } } };
    if (route.includes('/git/trees')) return { data: { sha: 'tree2' } };
    if (route.endsWith('/git/commits')) return { data: { sha: 'commit' } };
    if (route.includes('/git/refs/')) return { data: {} };
    throw new Error(`unexpected ${route}`);
  });
  const evaluate = vi.fn(async () => ({ allowed: options.verdict ?? true, reasons: [] }));
  const context = {
    repos: {
      resolve: async () => ({
        owner: 'owner',
        name: 'repo',
        visibility: options.visibility ?? 'private',
        path: options.path ?? 'games/sample',
        slug: 'sample',
      }),
    },
    app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    gate: { evaluate },
  } as unknown as OperationContext;
  const tree = () =>
    request.mock.calls.find(([route]) => route.includes('/git/trees'))?.[1]?.tree as
      { path: string; content: string }[] | undefined;
  return { context, request, evaluate, tree };
}

export const allowlist = { version: 1, assets: [{ id: TRACK, addedBy: 'creator' }] };
export const op = { kind: 'lock_slot_assets' as const, gameId: 'game', entries: [entry(TRACK)] };
