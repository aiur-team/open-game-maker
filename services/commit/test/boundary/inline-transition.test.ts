import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { AssetsLock, LockEntry } from '@ogm/contracts';

import { evaluateRules as evaluateBoundary } from '../../src/boundary/evaluate.js';
import { buildDiffInput, buildInlineDiffInput } from '../../src/boundary/inputs.js';
import { GitHubRequestError } from '../../src/github-request.js';
import type { Repository } from '../../src/types.js';
import { fakeRequest } from '../helpers.js';

const repository: Repository = { owner: 'fixture', name: 'game', visibility: 'private' };
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const entry = (value: string): LockEntry => ({
  id: 't3:x/art/sheet.png',
  path: 'art/sheet.png',
  sha256: sha256(value),
  source: 'vendored',
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
  added: '2026-12-15',
});
const lock = (assets: LockEntry[]): AssetsLock => ({ version: 1, family: 'any', pov: 'side', assets });

async function check(before: AssetsLock, after: AssetsLock, content: string, lockPath = 'assets.lock.json') {
  const { request } = fakeRequest(() => ({
    encoding: 'base64',
    content: Buffer.from(JSON.stringify(before)).toString('base64'),
  }));
  return evaluateBoundary(
    await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [
        { path: 'art/sheet.png', content },
        { path: lockPath, content: JSON.stringify(after) },
      ],
    }),
  );
}

describe('inline asset lock transitions', () => {
  it('keeps a previously locked small file pinned if it is changed', async () => {
    const before = lock([entry('old')]);
    expect((await check(before, lock([]), 'new')).allowed).toBe(false);
    expect(await check(before, lock([entry('new')]), 'new')).toEqual({ allowed: true, reasons: [] });
  });

  it('refuses conflicting pins when two entries share a changed file', async () => {
    const previous = { ...entry('old'), id: 't3:x/a' };
    const replacement = { ...entry('new'), id: 't3:x/b' };
    expect((await check(lock([previous]), lock([previous, replacement]), 'new')).allowed).toBe(false);
  });

  it('does not let a lock change upgrade a restricted library asset to a free repo copy', async () => {
    const base = {
      ...entry('bytes'),
      id: 't1:fixture/sheet@1',
      source: 'library' as const,
      rights: { ...entry('bytes').rights, redistribution: 'in-build' as const },
    };
    const head = { ...base, source: 'vendored' as const, rights: { ...base.rights, redistribution: 'free' as const } };
    expect((await check(lock([base]), lock([head]), 'bytes')).allowed).toBe(false);
    expect((await check(lock([base]), lock([head]), 'bytes', './assets.lock.json')).allowed).toBe(false);
    const recorded = { ...base, rights: { ...base.rights, attribution: 'Original attribution' } };
    const refreshed = {
      ...recorded,
      license: 'CC-BY-4.0',
      rights: { ...recorded.rights, attribution: 'Corrected attribution' },
    };
    const { request } = fakeRequest(() => ({
      encoding: 'base64',
      content: Buffer.from(JSON.stringify(lock([recorded]))).toString('base64'),
    }));
    const input = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [{ path: 'assets.lock.json', content: JSON.stringify(lock([refreshed])) }],
    });
    expect(evaluateBoundary(input).allowed).toBe(true);
  });

  it('does not allow a known library hash to be relabelled as a game-owned file', async () => {
    const base = { ...entry('bytes'), id: 't1:fixture/sheet@1', source: 'library' as const };
    expect((await check(lock([base]), lock([entry('bytes')]), 'bytes')).allowed).toBe(false);
  });

  it.each(['library', 'blob'] as const)(
    'refuses a lock-only addition whose bytes also appear in a new %s entry',
    async (source) => {
      const original = entry('bytes');
      const reference = {
        ...original,
        id: source === 'library' ? 't1:fixture/sheet@1' : 't3:x/a',
        source,
        rights: { ...original.rights, redistribution: source === 'blob' ? ('in-build' as const) : ('free' as const) },
      };
      const head = lock([reference, original]);
      const { request } = fakeRequest((call) => {
        if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
        if (call.route.endsWith('/git/trees/{tree_sha}')) {
          return {
            truncated: false,
            tree: [{ path: 'art/sheet.png', type: 'blob', mode: '100644', size: 5, sha: 'asset' }],
          };
        }
        const value = call.parameters.path === 'assets.lock.json' ? JSON.stringify(lock([])) : 'bytes';
        return { encoding: 'base64', content: Buffer.from(value).toString('base64'), type: 'file' };
      });
      const input = await buildInlineDiffInput({
        request,
        repository,
        baseSha: 'base-sha',
        blocklist: new Set(),
        profileNames: [],
        files: [{ path: 'assets.lock.json', content: JSON.stringify(head) }],
      });
      expect(evaluateBoundary(input).allowed).toBe(false);
    },
  );
});

describe('vendored provenance', () => {
  it('refuses an off-lock derivative whose source rights cannot be verified', async () => {
    const derived = { ...entry('bytes'), derived_from: ['t1:fixture/source@1'] };
    const verdict = await check(lock([]), lock([derived]), 'bytes');
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining('source rights') }),
    );
  });

  it('refuses new vendored library ids but allows generated atlas sprites', async () => {
    for (const id of ['t1:fixture/sheet@1', 't2:fixture/sheet@1']) {
      expect((await check(lock([]), lock([{ ...entry('bytes'), id }]), 'bytes')).allowed).toBe(false);
    }
    const id = 't1:angais-pixel-art-atlas/sprites/0@1.4m';
    expect((await check(lock([]), lock([{ ...entry('bytes'), id }]), 'bytes')).allowed).toBe(true);
  });

  it.each(['primary', 'companion'])(
    'does not relabel restricted blob %s bytes under a free vendored id',
    async (part) => {
      const base = {
        ...entry(part === 'primary' ? 'bytes' : 'different'),
        id: 't3:x/original',
        source: 'blob' as const,
        rights: { ...entry('bytes').rights, redistribution: 'in-build' as const },
        ...(part === 'companion' ? { files: [{ path: 'art/companion.png', sha256: sha256('bytes') }] } : {}),
      };
      const verdict = await check(lock([base]), lock([entry('bytes')]), 'bytes');
      expect(verdict.allowed).toBe(false);
      expect(verdict.reasons).toContainEqual(
        expect.objectContaining({ detail: expect.stringContaining('restricted blob') }),
      );
    },
  );

  it('does not give a derivative broader rights than its known source', async () => {
    const source = {
      ...entry('original'),
      id: 't1:fixture/sheet@1',
      source: 'library' as const,
      rights: { ...entry('original').rights, redistribution: 'in-build' as const },
    };
    const derived = { ...entry('bytes'), derived_from: [source.id] };
    expect((await check(lock([source]), lock([derived]), 'bytes')).allowed).toBe(false);
    const previouslyFree = { ...source, rights: { ...source.rights, redistribution: 'free' as const } };
    expect((await check(lock([previouslyFree]), lock([source, derived]), 'bytes')).allowed).toBe(false);
  });

  it('refuses a lock-only change that makes a repo copy non-redistributable', async () => {
    const original = entry('bytes');
    const restricted = { ...original, rights: { ...original.rights, redistribution: 'in-build' as const } };
    const { request } = fakeRequest(() => ({
      encoding: 'base64',
      content: Buffer.from(JSON.stringify(lock([original]))).toString('base64'),
    }));
    const input = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [{ path: 'assets.lock.json', content: JSON.stringify(lock([restricted])) }],
    });
    expect(evaluateBoundary(input).allowed).toBe(false);
  });
});

describe('vendored snapshot size', () => {
  it('enforces the snapshot size limit when unchanged files make a lock update too large', async () => {
    const mib = 1024 * 1024;
    const asset = {
      ...entry('bytes'),
      files: [
        { path: 'art/two.png', sha256: sha256('two') },
        { path: 'art/three.png', sha256: sha256('three') },
      ],
    };
    const assetsLock = lock([asset]);
    let lastBytes = 22 * mib;
    const { request } = fakeRequest((call) => {
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}')) {
        return {
          truncated: false,
          tree: [
            { type: 'blob', path: asset.path, size: 22 * mib },
            { type: 'blob', path: 'art/two.png', size: 22 * mib },
            { type: 'blob', path: 'art/three.png', size: lastBytes },
          ],
        };
      }
      return { encoding: 'base64', content: Buffer.from(JSON.stringify(assetsLock)).toString('base64') };
    });
    const options = {
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set<string>(),
      profileNames: [],
      files: [{ path: 'assets.lock.json', content: JSON.stringify(assetsLock) }],
    };
    expect(evaluateBoundary(await buildInlineDiffInput(options)).allowed).toBe(false);
    lastBytes = 20 * mib;
    expect(evaluateBoundary(await buildInlineDiffInput(options)).allowed).toBe(true);
  });
});

describe('newly pinned files', () => {
  it('verifies a newly locked file that is absent from an inline diff', async () => {
    const encoded = (content: string) => ({ encoding: 'base64', content: Buffer.from(content).toString('base64') });
    const run = async (existing: string | null, mode = '100644', size = Buffer.byteLength(existing ?? '')) => {
      const { request } = fakeRequest((call) => {
        if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
        if (call.route.endsWith('/git/trees/{tree_sha}')) {
          return {
            truncated: false,
            tree: existing === null ? [] : [{ path: 'art/sheet.png', type: 'blob', mode, size, sha: 'asset-sha' }],
          };
        }
        if (call.route.endsWith('/git/blobs/{file_sha}')) return encoded(existing ?? '');
        if (call.parameters.path === 'assets.lock.json') return encoded(JSON.stringify(lock([])));
        if (call.parameters.path === 'art/sheet.png' && existing !== null) {
          return { ...encoded(existing), type: 'file', size: Buffer.byteLength(existing) };
        }
        throw new GitHubRequestError('not found', 404);
      });
      return evaluateBoundary(
        await buildInlineDiffInput({
          request,
          repository,
          baseSha: 'base-sha',
          blocklist: new Set(),
          profileNames: [],
          files: [{ path: 'assets.lock.json', content: JSON.stringify(lock([entry('bytes')])) }],
        }),
      );
    };
    expect((await run(null)).allowed).toBe(false);
    expect((await run('wrong')).allowed).toBe(false);
    expect((await run('bytes')).allowed).toBe(true);
    expect((await run('bytes', '120000')).allowed).toBe(false);
    expect((await run('bytes', '100644', 25 * 1024 * 1024 + 1)).allowed).toBe(false);
  });

  it('checks an unchanged newly pinned file at the PR head', async () => {
    const encoded = (content: string) => ({
      encoding: 'base64',
      content: Buffer.from(content).toString('base64'),
      size: Buffer.byteLength(content),
    });
    const { request, calls } = fakeRequest((call) => {
      if (call.route.endsWith('/pulls/{pull_number}')) return { head: { sha: 'head' }, base: { sha: 'base' } };
      if (call.route.includes('/compare/')) return { merge_base_commit: { sha: 'base' } };
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}')) {
        return {
          truncated: false,
          tree: [{ path: 'art/sheet.png', type: 'blob', mode: '100644', size: 5, sha: 'asset' }],
        };
      }
      if (call.route.endsWith('/git/blobs/{file_sha}')) {
        return encoded(call.parameters.file_sha === 'lock-blob' ? JSON.stringify(lock([entry('bytes')])) : 'bytes');
      }
      if (call.parameters.path === 'assets.lock.json') {
        return encoded(JSON.stringify(call.parameters.ref === 'base' ? lock([]) : lock([entry('bytes')])));
      }
      throw new GitHubRequestError('not found', 404);
    });
    const built = await buildDiffInput({
      request,
      repository,
      prNumber: 7,
      pull: { number: 7, headSha: 'head', draft: false },
      changed: [{ filename: 'assets.lock.json', status: 'modified', sha: 'lock-blob' }],
      blocklist: new Set(),
      profileNames: [],
    });
    expect(evaluateBoundary(built.input).allowed).toBe(true);
    expect(calls).toContainEqual(
      expect.objectContaining({ parameters: expect.objectContaining({ commit_sha: 'head' }) }),
    );
  });
});

describe('PR lock comparison', () => {
  it('compares a changed PR lock against the selected base lock', async () => {
    const encoded = (value: string) => ({
      encoding: 'base64',
      content: Buffer.from(value).toString('base64'),
      size: Buffer.byteLength(value),
    });
    const { request, calls } = fakeRequest((call) => {
      if (call.route.endsWith('/pulls/{pull_number}')) return { head: { sha: 'head' }, base: { sha: 'base' } };
      if (call.route.includes('/compare/')) return { merge_base_commit: { sha: 'base' } };
      if (call.route.endsWith('/git/blobs/{file_sha}')) {
        return encoded(call.parameters.file_sha === 'lock' ? JSON.stringify(lock([])) : 'new');
      }
      if (call.route.endsWith('/contents/{path}')) {
        return encoded(JSON.stringify(call.parameters.ref === 'base' ? lock([entry('old')]) : lock([])));
      }
      throw new Error(`unexpected route ${call.route}`);
    });
    const built = await buildDiffInput({
      request,
      repository,
      prNumber: 7,
      pull: { number: 7, headSha: 'head', draft: false },
      changed: [
        { filename: 'art/sheet.png', status: 'modified', sha: 'file' },
        { filename: 'assets.lock.json', status: 'modified', sha: 'lock' },
      ],
      blocklist: new Set(),
      profileNames: [],
    });
    expect(evaluateBoundary(built.input).allowed).toBe(false);
    expect(calls).toContainEqual(expect.objectContaining({ parameters: expect.objectContaining({ ref: 'base' }) }));
  });
});

describe('pull request merge bases', () => {
  it('compares the lock with the PR merge base when the target branch has advanced', async () => {
    const targetOnly = { ...entry('target'), id: 't3:x/art/target.png', path: 'art/target.png' };
    const head = lock([entry('bytes')]);
    const encoded = (value: string) => ({
      encoding: 'base64',
      content: Buffer.from(value).toString('base64'),
      size: Buffer.byteLength(value),
    });
    const { request, calls } = fakeRequest((call) => {
      if (call.route.endsWith('/pulls/{pull_number}')) return { head: { sha: 'head' }, base: { sha: 'target' } };
      if (call.route.includes('/compare/')) return { merge_base_commit: { sha: 'fork' } };
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}')) {
        return { truncated: false, tree: [{ path: 'art/sheet.png', type: 'blob', mode: '100644' }] };
      }
      if (call.route.endsWith('/git/blobs/{file_sha}')) {
        return encoded(call.parameters.file_sha === 'merge-lock' ? JSON.stringify(head) : 'bytes');
      }
      if (call.route.endsWith('/contents/{path}')) {
        return encoded(
          JSON.stringify(
            call.parameters.ref === 'head' ? head : call.parameters.ref === 'fork' ? lock([]) : lock([targetOnly]),
          ),
        );
      }
      throw new Error(`unexpected route ${call.route}`);
    });
    const built = await buildDiffInput({
      request,
      repository,
      prNumber: 7,
      pull: { number: 7, headSha: 'head', draft: false },
      changed: [
        { filename: 'art/sheet.png', status: 'added', sha: 'merge-file' },
        { filename: 'assets.lock.json', status: 'modified', sha: 'merge-lock' },
      ],
      blocklist: new Set(),
      profileNames: [],
    });
    expect(evaluateBoundary(built.input)).toEqual({ allowed: true, reasons: [] });
    expect(calls).toContainEqual(expect.objectContaining({ parameters: expect.objectContaining({ ref: 'fork' }) }));
  });
});
