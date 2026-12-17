import { expect, it } from 'vitest';
import type { LockEntry } from '@ogm/contracts';

import { resolveEntry } from '../src/resolve.js';
import { tempDir } from './helpers.js';

it('does not suggest copying a library pack when a vendored file is missing', async () => {
  const entry: LockEntry = {
    id: 't1:example-pack/asset@1.0',
    path: 'assets/example.png',
    sha256: 'a'.repeat(64),
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-12-01',
  };
  const result = await resolveEntry(entry, { cwd: tempDir(), assetsRoot: null, blobRoot: null });

  expect(result).toMatchObject({ ok: false, rule: 'missing-file', fix: expect.stringContaining('host reference') });
  if (!result.ok) {
    expect(result.fix).not.toContain('--vendor');
    expect(result.fix).toContain('or choose another asset');
  }
});

it('does not suggest recopying a missing Pixel Art Atlas row', async () => {
  const entry: LockEntry = {
    id: 't1:angais-pixel-art-atlas/sprites/0@1.4m',
    path: 'assets/sprite.png',
    sha256: 'a'.repeat(64),
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-12-01',
  };
  const result = await resolveEntry(entry, { cwd: tempDir(), assetsRoot: null, blobRoot: null });

  expect(result).toMatchObject({ ok: false, fix: expect.stringContaining('do not use Pixel Art Atlas rows') });
  if (!result.ok) expect(result.fix).not.toContain('gm assets use');
});
