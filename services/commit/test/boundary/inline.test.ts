import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { AssetsLock, LockEntry } from '@ogm/contracts';

import { evaluateRules as evaluateBoundary } from '../../src/boundary/evaluate.js';
import { buildDiffInput, buildInlineDiffInput, buildInlineTreeInput } from '../../src/boundary/inputs.js';
import type { Repository } from '../../src/types.js';
import { fakeRequest } from '../helpers.js';

const repository: Repository = { owner: 'fixture', name: 'game', visibility: 'private' };
const content = '\0'.repeat(300 * 1024);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const entry = (path: string, value: string): LockEntry => ({
  id: `t3:x/${path}`,
  path,
  sha256: digest(value),
  source: 'vendored',
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
  added: '2026-12-15',
});
const lock = (assets: LockEntry[]): AssetsLock => ({ version: 1, family: 'any', pov: 'side', assets });
const encoded = (value: string) => ({
  content: Buffer.from(value).toString('base64'),
  encoding: 'base64',
  size: Buffer.byteLength(value),
});

describe('vendored assets in changed game folders', () => {
  it('reads the selected game lock at the PR head', async () => {
    const headLock = lock([entry('art/sheet.png', content)]);
    let mode = '100644';
    const { request, calls } = fakeRequest((call) => {
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}')) {
        return {
          truncated: false,
          tree: [{ path: 'games/x/art/sheet.png', type: 'blob', mode, size: content.length, sha: 'blob-sha' }],
        };
      }
      if (call.route.endsWith('/git/blobs/{file_sha}')) {
        return encoded(call.parameters.file_sha === 'lock-blob-sha' ? JSON.stringify(headLock) : content);
      }
      if (call.route.endsWith('/pulls/{pull_number}')) {
        return { head: { sha: 'head-sha' }, base: { sha: 'base-sha' }, draft: false };
      }
      if (call.route.includes('/compare/')) return { merge_base_commit: { sha: 'base-sha' } };
      if (call.route.endsWith('/contents/{path}')) {
        return encoded(
          JSON.stringify(
            call.parameters.path === 'games/x/assets.lock.json' && call.parameters.ref === 'head-sha'
              ? headLock
              : lock([]),
          ),
        );
      }
      throw new Error(`unexpected route ${call.route}`);
    });
    const built = await buildDiffInput({
      request,
      repository,
      prNumber: 7,
      pull: { number: 7, headSha: 'head-sha', draft: false },
      changed: [
        { filename: 'games/x/art/sheet.png', status: 'added', sha: 'blob-sha' },
        { filename: 'games/x/assets.lock.json', status: 'modified', sha: 'lock-blob-sha' },
      ],
      blocklist: new Set(),
      profileNames: [],
      gamePath: 'games/x',
    });
    expect(evaluateBoundary(built.input)).toEqual({ allowed: true, reasons: [] });
    expect(calls).toContainEqual(
      expect.objectContaining({
        parameters: expect.objectContaining({ path: 'games/x/assets.lock.json', ref: 'head-sha' }),
      }),
    );
    mode = '120000';
    const changed = [{ filename: 'games/x/art/sheet.png', status: 'modified', sha: 'blob-sha' }];
    const unsafe = await buildDiffInput({
      request,
      repository,
      prNumber: 7,
      pull: { number: 7, headSha: 'head-sha', draft: false },
      changed,
      blocklist: new Set(),
      profileNames: [],
      gamePath: 'games/x',
    });
    expect(evaluateBoundary(unsafe.input).allowed).toBe(false);
  });

  it('checks inline files against their updated lock and falls back to the selected base lock', async () => {
    const { request, calls } = fakeRequest(() => encoded(JSON.stringify(lock([]))));
    const options = {
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set<string>(),
      profileNames: [],
      gamePath: 'games/x',
    };
    const image = { path: 'games/x/art/sheet.png', content };
    const updated = {
      path: 'games/x/assets.lock.json',
      content: JSON.stringify(lock([entry('art/sheet.png', content)])),
    };
    expect(evaluateBoundary(await buildInlineDiffInput({ ...options, files: [image, updated] }))).toEqual({
      allowed: true,
      reasons: [],
    });
    expect(evaluateBoundary(await buildInlineDiffInput({ ...options, files: [image] })).allowed).toBe(false);
    expect(calls).toContainEqual(
      expect.objectContaining({
        parameters: expect.objectContaining({ path: 'games/x/assets.lock.json', ref: 'base-sha' }),
      }),
    );
    await expect(buildInlineDiffInput({ ...options, files: [{ ...updated, content: '{' }] })).rejects.toThrow();
  });
});

describe('vendored path integrity', () => {
  it('refuses an edited locked path even when its new bytes match another entry', async () => {
    const original = entry('art/sheet.png', 'old');
    const other = entry('art/other.png', content);
    const { request } = fakeRequest(() => encoded(JSON.stringify(lock([other, original]))));
    const options = {
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set<string>(),
      profileNames: [],
      files: [{ path: 'art/sheet.png', content }],
    };
    const verdict = evaluateBoundary(await buildInlineDiffInput(options));
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons).toContainEqual(expect.objectContaining({ path: 'art/sheet.png' }));
    const smallEdit = await buildInlineDiffInput({ ...options, files: [{ path: 'art/sheet.png', content: 'new' }] });
    expect(evaluateBoundary(smallEdit).allowed).toBe(false);
  });

  it('requires deletions and renames to remove the old path from the head lock', async () => {
    const small = 'small png';
    let headLock = lock([entry('art/sheet.png', small)]);
    const { request } = fakeRequest((call) => {
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}')) {
        return { truncated: false, tree: [{ path: 'art/new.png', type: 'blob', mode: '100644' }] };
      }
      return call.route.endsWith('/git/blobs/{file_sha}') ? encoded(small) : encoded(JSON.stringify(headLock));
    });
    const options = {
      request,
      repository,
      prNumber: 7,
      pull: { number: 7, headSha: 'head-sha', draft: false },
      blocklist: new Set<string>(),
      profileNames: [],
    };
    const renamed = {
      filename: 'art/new.png',
      previous_filename: 'art/sheet.png',
      status: 'renamed',
      sha: 'small-blob-sha',
    };
    expect(evaluateBoundary((await buildDiffInput({ ...options, changed: [renamed] })).input).allowed).toBe(false);
    expect(
      evaluateBoundary(
        (await buildDiffInput({ ...options, changed: [{ filename: 'art/sheet.png', status: 'removed', sha: '' }] }))
          .input,
      ).allowed,
    ).toBe(false);
    headLock = lock([entry('art/new.png', small)]);
    expect(evaluateBoundary((await buildDiffInput({ ...options, changed: [renamed] })).input).allowed).toBe(true);
  });

  it('refuses an unlisted small asset in a monorepo game folder', async () => {
    const { request } = fakeRequest(() => encoded(JSON.stringify(lock([]))));
    const input = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      gamePath: 'games/x',
      files: [{ path: 'games/x/assets/icon.png', content: '\0small' }],
    });
    expect(evaluateBoundary(input)).toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ path: 'games/x/assets/icon.png' })],
    });
  });
});

describe('shared and normalized vendored paths', () => {
  it('refuses library copies and known restricted blob copies in complete trees', () => {
    const owned = entry('art/sheet.png', content);
    const libraryCopy = { ...owned, id: 't1:fixture/sheet@1' };
    const restricted = {
      ...owned,
      id: 't3:x/a',
      source: 'blob' as const,
      rights: { ...owned.rights, redistribution: 'in-build' as const },
    };
    const source = { ...restricted, id: 't1:fixture/source@1', source: 'library' as const, sha256: digest('source') };
    const derived = { ...owned, id: 't3:x/b', derived_from: [source.id] };
    for (const entries of [[libraryCopy], [restricted, { ...owned, id: 't3:x/b' }], [source, derived]]) {
      const input = buildInlineTreeInput({
        visibility: 'private',
        blocklist: new Set(),
        profileNames: [],
        files: [
          { path: 'art/sheet.png', content },
          { path: 'assets.lock.json', content: JSON.stringify(lock(entries)) },
        ],
      });
      expect(evaluateBoundary(input).allowed).toBe(false);
    }
  });

  it('rejects a restricted file even when a different free entry names the same path', async () => {
    const free = { ...entry('art/sheet.png', 'different bytes'), id: 't3:x/a' };
    const restricted = {
      ...entry('art/sheet.png', content),
      id: 't3:x/b',
      rights: { ...free.rights, redistribution: 'in-build' as const },
    };
    const { request } = fakeRequest(() => encoded(JSON.stringify(lock([free, restricted]))));
    const input = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [{ path: 'art/sheet.png', content }],
    });
    expect(evaluateBoundary(input).allowed).toBe(false);

    const { request: emptyBase } = fakeRequest(() => encoded(JSON.stringify(lock([]))));
    const valid = await buildInlineDiffInput({
      request: emptyBase,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [
        { path: 'art/sheet.png', content },
        { path: 'assets.lock.json', content: JSON.stringify(lock([entry('art/sheet.png', content)])) },
      ],
    });
    expect(evaluateBoundary(valid)).toEqual({ allowed: true, reasons: [] });
  });
});

describe('normalized vendored paths', () => {
  it('accepts an equivalent normalized repo path with the matching hash', async () => {
    const asset = { ...entry('art/sheet.png', content), path: 'art/./sheet.png' };
    const { request } = fakeRequest(() => encoded(JSON.stringify(lock([asset]))));
    const input = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [{ path: 'art/sheet.png', content }],
    });
    expect(evaluateBoundary(input)).toEqual({ allowed: true, reasons: [] });
    const changed = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [{ path: 'art/sheet.png', content: 'edited' }],
    });
    expect(evaluateBoundary(changed).allowed).toBe(false);
  });

  it('uses the same normalized paths when evaluating a complete tree', () => {
    const asset = { ...entry('art/sheet.png', content), path: 'art/./sheet.png' };
    const input = buildInlineTreeInput({
      visibility: 'private',
      blocklist: new Set(),
      profileNames: [],
      files: [
        { path: 'art/sheet.png', content },
        { path: 'assets.lock.json', content: JSON.stringify(lock([asset])) },
      ],
    });
    expect(evaluateBoundary(input)).toEqual({ allowed: true, reasons: [] });
  });

  it('refuses a vendored symbolic link in a complete tree', () => {
    const content = 'target.png';
    const asset = entry('art/sheet.png', content);
    const input = buildInlineTreeInput({
      visibility: 'private',
      blocklist: new Set(),
      profileNames: [],
      files: [
        { path: asset.path, content, mode: '120000' },
        { path: 'assets.lock.json', content: JSON.stringify(lock([asset])) },
      ],
    });
    expect(evaluateBoundary(input).allowed).toBe(false);
  });

  it('refuses a small vendored file whose rights forbid repository redistribution', async () => {
    const small = 'small file';
    const asset = {
      ...entry('art/sheet.png', small),
      rights: { ...entry('art/sheet.png', small).rights, redistribution: 'none' as const },
    };
    const { request } = fakeRequest(() => encoded(JSON.stringify(lock([asset]))));
    const input = await buildInlineDiffInput({
      request,
      repository,
      baseSha: 'base-sha',
      blocklist: new Set(),
      profileNames: [],
      files: [{ path: 'art/sheet.png', content: small }],
    });
    expect(evaluateBoundary(input)).toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ detail: expect.stringContaining('redistribution') })],
    });
  });
});
