import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLibraryInventory } from '@ogm/asset-cards';
import { expect, it, vi } from 'vitest';

import type { BoundaryInput } from '../../src/boundary/types.js';
import { withVerifiedSources } from '../../src/boundary/verified-sources.js';

const verifier = vi.hoisted(() => vi.fn());
vi.mock('@ogm/asset-cards', async (original) => ({
  ...(await original<typeof import('@ogm/asset-cards')>()),
  verifyLibraryInventory: verifier,
}));

it('retries a library changed during a scan but refuses a stable inventory mismatch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'host-library-change-'));
  mkdirSync(join(root, 'packs'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  const input: BoundaryInput = {
    mode: 'tree',
    actor: 'agent',
    visibility: 'private',
    draft: false,
    files: [],
    lockfile: null,
    blocklist: new Set(),
    profileNames: [],
    inventoryText: await createLibraryInventory(root, []),
  };
  verifier.mockRejectedValueOnce(
    new Error('inventory mismatch: host library is incomplete or changed', {
      cause: new Error('library changed during inventory scan'),
    }),
  );
  const unstable = await withVerifiedSources(input, root, { requireHost: true });
  expect(unstable.inventoryUnavailable).toBe(true);
  expect(unstable.inventoryFailure).toBe('host asset library verification is unavailable');

  verifier.mockRejectedValueOnce(new Error('inventory mismatch: expected a, actual b'));
  const mismatch = await withVerifiedSources(input, root, { requireHost: true });
  expect(mismatch.inventoryUnavailable).toBe(false);
  expect(mismatch.inventoryFailure).toBe('asset inventory mismatch with the host library');
});
