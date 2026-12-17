import { expect, it } from 'vitest';

import type { AssetsLock, LockEntry } from '@ogm/contracts';

import { sizeRule } from '../../src/boundary/rules/size.js';
import { evaluateTree, type BoundaryFile, type BoundaryInput } from './rule-evaluator.js';

it('limits vendored files in the complete game tree to 64 MiB', () => {
  const mib = 1024 * 1024;
  const sha256 = '0'.repeat(64);
  const asset: LockEntry = {
    id: 't3:x/art/one',
    path: 'art/one.png',
    sha256,
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    files: [
      { path: 'art/two.png', sha256 },
      { path: 'art/three.png', sha256 },
    ],
    added: '2026-12-16',
  };
  const lockfile: AssetsLock = { version: 1, family: 'any', pov: 'iso', assets: [asset] };
  const files: BoundaryFile[] = [asset.path, ...asset.files!.map((item) => item.path)].map((path) => ({
    path,
    status: 'added',
    bytes: 22 * mib,
    sha256,
    binary: true,
  }));
  const input: Omit<BoundaryInput, 'mode'> = {
    actor: 'agent',
    blocklist: new Set(),
    draft: false,
    files,
    lockfile,
    profileNames: [],
    visibility: 'private',
  };
  expect(evaluateTree(input).reasons).toContainEqual(
    expect.objectContaining({ code: 'size', detail: expect.stringContaining('64 MiB') }),
  );
  files[2]!.bytes = 20 * mib;
  expect(evaluateTree(input).allowed).toBe(true);
});

it('allows a larger inventory metadata file while retaining the asset size cap', () => {
  const mib = 1024 * 1024;
  const input: BoundaryInput = {
    mode: 'tree',
    actor: 'agent',
    blocklist: new Set(),
    draft: false,
    files: [
      { path: 'assets.inventory.json', status: 'added', bytes: 40 * mib, sha256: '', binary: false },
      { path: 'art/asset.png', status: 'added', bytes: 40 * mib, sha256: '', binary: true },
    ],
    lockfile: null,
    profileNames: [],
    visibility: 'private',
  };
  expect(sizeRule(input)).toEqual([expect.objectContaining({ path: 'art/asset.png' })]);
  input.lockfile = {
    version: 1,
    family: 'any',
    pov: 'side',
    assets: [
      {
        id: 't3:x/inventory',
        path: 'assets.inventory.json',
        sha256: '0'.repeat(64),
        source: 'vendored',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        added: '2026-12-16',
      },
    ],
  };
  expect(sizeRule(input)).toContainEqual(
    expect.objectContaining({ path: 'assets.inventory.json', detail: expect.stringContaining('25 MiB') }),
  );
  input.lockfile = null;
  input.files[0]!.bytes = 80 * mib + 1;
  expect(sizeRule(input)).toContainEqual(
    expect.objectContaining({ path: 'assets.inventory.json', detail: expect.stringContaining('80 MiB') }),
  );
});
