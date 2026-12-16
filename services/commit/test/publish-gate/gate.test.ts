import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { AssetsLock, LockEntry } from '@ogm/contracts';

import type { BoundaryApi } from '../../src/boundary/api-client.js';
import type { BlocklistLoader } from '../../src/boundary/blocklist.js';
import { GitHubRateLimitError } from '../../src/github-request.js';
import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import type { GitHubApp, GitHubRequest, Repository } from '../../src/types.js';
import { contextWith, fakeRequest } from '../helpers.js';
import { encoded, treeRequest } from './tree-fixture.js';

const repository: Repository = { owner: 'alice', name: 'gm-game-1', visibility: 'private' };
const sha256 = createHash('sha256').update('x').digest('hex');

function lock(assets: LockEntry[] = []): AssetsLock {
  return { version: 1, family: 'any', pov: 'iso', assets };
}

function dependencies(request: GitHubRequest): { app: GitHubApp; api: BoundaryApi; blocklist: BlocklistLoader } {
  return {
    app: contextWith(request).app,
    api: {
      async activeRepositories() {
        return [];
      },
      async piiTerms() {
        return [];
      },
    },
    blocklist: {
      async load() {
        return new Set<string>();
      },
    },
  };
}

describe('RealBoundaryGate', () => {
  it('checks a staged fork diff and rejects changes outside the target game', async () => {
    const request = fakeRequest((call) => {
      if (call.route.includes('/compare/'))
        return { status: 'ahead', files: [{ filename: 'games/other/main.ts', status: 'modified', sha: 'blob' }] };
      if (call.route.includes('/git/blobs/')) return { ...encoded('safe content'), size: 12 };
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));
    await expect(
      gate.evaluate({
        kind: 'promote_fork_stage',
        gameId: 'game-1',
        repository,
        baseSha: 'base',
        sha: 'head',
        gamePath: 'games/castle-game',
      }),
    ).resolves.toMatchObject({ allowed: false });
  });

  it('rejects unregistered asset bytes inside the target game folder', async () => {
    const request = fakeRequest((call) => {
      if (call.route.includes('/compare/'))
        return {
          status: 'ahead',
          files: [{ filename: 'games/castle-game/assets/private.png', status: 'added', sha: 'blob' }],
        };
      if (call.route.includes('/git/blobs/')) return { ...encoded('small image'), size: 11 };
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));
    await expect(
      gate.evaluate({
        kind: 'promote_fork_stage',
        gameId: 'game-1',
        repository,
        baseSha: 'base',
        sha: 'head',
        gamePath: 'games/castle-game',
      }),
    ).resolves.toMatchObject({ allowed: false, reasons: [expect.objectContaining({ code: 'rights' })] });
  });

  it('reads the target game lock when checking staged asset rights', async () => {
    const asset: LockEntry = {
      id: 't1:private/asset@1.0',
      sha256,
      path: 'assets/private.png',
      source: 'vendored',
      license: 'private',
      rights: { uses: ['in-game'], audience: 'private', redistribution: 'none', attribution: null },
      added: '2026-11-01',
    };
    const content = JSON.stringify(lock([asset]));
    const request = fakeRequest((call) => {
      if (call.route.includes('/compare/'))
        return {
          status: 'ahead',
          files: [{ filename: 'games/castle-game/assets.lock.json', status: 'modified', sha: 'rights-blob' }],
        };
      if (call.route.includes('/git/blobs/')) return encoded(content);
      if (call.route.endsWith('/contents/{path}')) {
        expect(call.parameters.path).toBe('games/castle-game/assets.lock.json');
        return encoded(content);
      }
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));
    await expect(
      gate.evaluate({
        kind: 'promote_fork_stage',
        gameId: 'game-1',
        repository: { ...repository, visibility: 'public' },
        baseSha: 'base',
        sha: 'head',
        gamePath: 'games/castle-game',
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reasons: expect.arrayContaining([expect.objectContaining({ code: 'rights' })]),
    });
  });

  it('checks symbolic link targets even when the filename has a binary extension', async () => {
    const request = fakeRequest((call) => {
      if (call.route.includes('/compare/'))
        return {
          status: 'ahead',
          files: [{ filename: 'games/castle-game/link.png', status: 'added', sha: 'link-blob' }],
        };
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}'))
        return {
          truncated: false,
          tree: [
            { path: 'games/castle-game/link.png', mode: '120000', type: 'blob', sha: 'link-blob' },
            { path: 'games/castle-game/assets.lock.json', mode: '100644', type: 'blob', sha: 'lock-blob' },
          ],
        };
      if (call.route.includes('/git/blobs/'))
        return encoded(call.parameters.file_sha === 'link-blob' ? '../../../etc/passwd' : JSON.stringify(lock()));
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));
    await expect(
      gate.evaluate({
        kind: 'promote_fork_stage',
        gameId: 'game-1',
        repository,
        baseSha: 'base',
        sha: 'head',
        gamePath: 'games/castle-game',
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reasons: expect.arrayContaining([expect.objectContaining({ code: 'path' })]),
    });
  });

  it('propagates rate limits so callers can report a retryable failure', async () => {
    const request = vi.fn<GitHubRequest>().mockRejectedValue(new GitHubRateLimitError());
    const gate = new RealBoundaryGate(dependencies(request));
    await expect(
      gate.evaluate({ kind: 'create_game', gameId: 'game-1', repository, sha: 'sha', targetVisibility: 'private' }),
    ).rejects.toBeInstanceOf(GitHubRateLimitError);
  });

  it('refuses making a Synty tree public and names the asset', async () => {
    const asset: LockEntry = {
      id: 't1:synty-polygon-dungeon/barrel@1.0',
      sha256,
      path: 'Models/SM_Prop_Barrel.glb',
      source: 'library',
      license: 'LicenseRef-Synty',
      rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null },
      added: '2026-11-01',
    };
    const gate = new RealBoundaryGate(dependencies(treeRequest(lock([asset]))));

    const verdict = await gate.evaluate({
      kind: 'set_visibility',
      gameId: 'game-1',
      repository,
      targetVisibility: 'public',
    });

    expect(verdict).toMatchObject({
      allowed: false,
      reasons: [
        expect.objectContaining({ code: 'rights', path: asset.path, detail: expect.stringContaining(asset.id) }),
      ],
    });
  });

  it('allows releasing a clean tree from a public repository', async () => {
    const gate = new RealBoundaryGate(dependencies(treeRequest(lock())));

    await expect(
      gate.evaluate({
        kind: 'release',
        gameId: 'game-1',
        repository: { ...repository, visibility: 'public' },
        sha: 'release-sha',
      }),
    ).resolves.toEqual({ allowed: true, reasons: [] });
  });

  it('refuses releasing a rights-restricted tree from a public repository', async () => {
    const asset: LockEntry = {
      id: 't1:synty-polygon-dungeon/barrel@1.0',
      sha256,
      path: 'Models/SM_Prop_Barrel.glb',
      source: 'library',
      license: 'LicenseRef-Synty',
      rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null },
      added: '2026-11-01',
    };
    const gate = new RealBoundaryGate(dependencies(treeRequest(lock([asset]))));

    await expect(
      gate.evaluate({
        kind: 'release',
        gameId: 'game-1',
        repository: { ...repository, visibility: 'public' },
        sha: 'release-sha',
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reasons: [
        expect.objectContaining({ code: 'rights', path: asset.path, detail: expect.stringContaining(asset.id) }),
      ],
    });
  });

  it('checks an inline public template before its repository exists', async () => {
    const gate = new RealBoundaryGate({
      ...dependencies(fakeRequest(() => ({})).request),
      app: {
        async forOwner() {
          throw new Error('repository must not be read');
        },
        async identity() {
          throw new Error('unused');
        },
      },
    });

    await expect(
      gate.evaluate({
        kind: 'set_visibility',
        gameId: 'game-1',
        repository,
        targetVisibility: 'public',
        files: [
          { path: 'assets.lock.json', content: JSON.stringify(lock()) },
          { path: '.github/workflows/ci.yml', content: 'name: ci\n' },
        ],
      }),
    ).resolves.toEqual({ allowed: true, reasons: [] });
  });

  it('refuses a merge when the evaluated pull head differs from the pinned head', async () => {
    const request = fakeRequest((call) => {
      if (call.route.endsWith('/pulls/{pull_number}')) return { head: { sha: 'new-head' }, draft: false };
      if (call.route.endsWith('/pulls/{pull_number}/files')) return [];
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));

    await expect(
      gate.evaluate({ kind: 'merge', gameId: 'game-1', repository, prNumber: 7, sha: 'old-head' }),
    ).resolves.toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ code: 'denylist', detail: expect.stringContaining('head changed') })],
    });
  });

  it('checks inline fold content against the diff rules', async () => {
    const request = fakeRequest((call) => {
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));

    const verdict = await gate.evaluate({
      kind: 'fold_design',
      gameId: 'game-1',
      repository,
      sha: 'base-sha',
      files: [{ path: 'design/secrets.ts', content: 'const token = "ghp_abcdefghijklmnopqrstuvwxyz123456";' }],
    });

    expect(verdict).toMatchObject({ allowed: false, reasons: [expect.objectContaining({ code: 'secret' })] });
  });

  it('checks inline allowlist content against the diff rules', async () => {
    const request = fakeRequest((call) => {
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));
    const verdict = await gate.evaluate({
      kind: 'update_asset_allowlist',
      gameId: 'game-1',
      repository,
      sha: 'base-sha',
      files: [{ path: 'docs/sample/assets.allow.json', content: 'ghp_abcdefghijklmnopqrstuvwxyz123456' }],
    });
    expect(verdict).toMatchObject({ allowed: false, reasons: [expect.objectContaining({ code: 'secret' })] });
  });

  it('checks a slot asset lock against the diff rules and the game folder', async () => {
    const request = fakeRequest((call) => {
      if (call.route.endsWith('/contents/{path}')) return encoded(JSON.stringify(lock()));
      throw new Error(`unexpected route ${call.route}`);
    }).request;
    const gate = new RealBoundaryGate(dependencies(request));
    const verdict = await gate.evaluate({
      kind: 'lock_slot_assets',
      gameId: 'game-1',
      repository,
      sha: 'base-sha',
      gamePath: 'games/sample',
      files: [
        { path: 'games/sample/CREDITS.md', content: 'ghp_abcdefghijklmnopqrstuvwxyz123456' },
        { path: 'games/other/assets.lock.json', content: '{}' },
      ],
    });
    expect(verdict).toMatchObject({
      allowed: false,
      reasons: expect.arrayContaining([
        expect.objectContaining({ code: 'secret' }),
        expect.objectContaining({ code: 'path', path: 'games/other/assets.lock.json' }),
      ]),
    });
  });

  it('fails closed without leaking an I/O error message', async () => {
    const gate = new RealBoundaryGate({
      ...dependencies(fakeRequest(() => ({})).request),
      app: {
        forOwner: vi.fn(async () => {
          throw new TypeError('credential leaked here');
        }),
        async identity() {
          throw new Error('unused');
        },
      },
    });

    await expect(
      gate.evaluate({
        kind: 'release',
        gameId: 'game-1',
        repository,
        sha: 'release-sha',
      }),
    ).resolves.toEqual({
      allowed: false,
      reasons: [{ code: 'denylist', detail: 'gate error: TypeError' }],
    });
  });

  it('allows a private visibility change without reading the repository', async () => {
    const forOwner = vi.fn(async () => {
      throw new Error('must not run');
    });
    const gate = new RealBoundaryGate({
      ...dependencies(fakeRequest(() => ({})).request),
      app: {
        forOwner,
        async identity() {
          throw new Error('unused');
        },
      },
    });

    await expect(
      gate.evaluate({
        kind: 'set_visibility',
        gameId: 'game-1',
        repository: { ...repository, visibility: 'public' },
        targetVisibility: 'private',
      }),
    ).resolves.toEqual({ allowed: true, reasons: [] });
    expect(forOwner).not.toHaveBeenCalled();
  });
});

it('allows recorded media paths in release notes and still refuses an adjacent email', async () => {
  const path = 'docs/decisions.md';
  const notes = 'Watch assets-local/review/blobs/996-clip/ee908d0b/jiggle/page@22f4a9c7bd192fec4eff27eef7870701.webm';
  const check = (content: string) =>
    new RealBoundaryGate(dependencies(treeRequest(lock(), { [path]: content }))).evaluate({
      kind: 'release',
      gameId: 'game-1',
      repository: { ...repository, visibility: 'public' },
      sha: 'release-sha',
    });

  await expect(check(notes)).resolves.toEqual({ allowed: true, reasons: [] });
  await expect(check(`${notes} or contact owner@example.org.`)).resolves.toEqual({
    allowed: false,
    reasons: [{ code: 'pii', path, detail: 'personal information (email address) at line 1' }],
  });
});
