import { expect, it } from 'vitest';

import type { LockEntry } from '@ogm/contracts';

import { vendoredRule } from '../../src/boundary/rules/vendored.js';
import type { BoundaryInput } from '../../src/boundary/types.js';

function libraryRefusal(id: string) {
  const entry: LockEntry = {
    id,
    path: 'assets/props/barrel.glb',
    sha256: 'c'.repeat(64),
    source: 'library',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-11-01',
  };
  const input: BoundaryInput = {
    mode: 'diff',
    actor: 'agent',
    visibility: 'private',
    draft: true,
    files: [{ path: entry.path, status: 'added', bytes: 4096, sha256: entry.sha256, binary: true }],
    lockfile: { version: 1, family: 'any', pov: 'iso', assets: [entry] },
    blocklist: new Set(),
    profileNames: [],
  };
  return vendoredRule(input)[0];
}

it('directs copied library assets to a host reference', () => {
  const id = 't1:kenney-dungeon/barrel@1.0';
  const reason = libraryRefusal(id);
  expect(reason?.detail).toContain('library pack assets stay on the host');
  expect(reason?.detail).toContain(`Try: gm assets use ${id}`);
  expect(reason?.detail).not.toContain('gm assets vendor');
});

it('does not recommend recopying a Pixel Art Atlas row', () => {
  const reason = libraryRefusal('t1:angais-pixel-art-atlas/sprites/0@1.4m');
  expect(reason?.detail).toContain('choose another asset');
  expect(reason?.detail).not.toContain('gm assets use');
});
