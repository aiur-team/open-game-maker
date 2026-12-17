import { expect, it, vi } from 'vitest';

import { resolveEntry } from '../src/resolve.js';

const contained = vi.hoisted(() => vi.fn());
vi.mock('../src/context.js', async (original) => ({
  ...(await original<typeof import('../src/context.js')>()),
  resolveContainedPath: contained,
}));

it('propagates unavailable host storage while still reporting a genuinely absent file', async () => {
  const entry = {
    id: 't3:game/audio',
    path: 'audio.ogg',
    sha256: 'a'.repeat(64),
    source: 'blob' as const,
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: null,
    },
    added: '2026-12-06',
  };
  const locations = { cwd: '/fixture', assetsRoot: null, blobRoot: '/fixture' };
  contained.mockRejectedValueOnce(Object.assign(new Error('permission denied'), { code: 'EACCES' }));
  await expect(resolveEntry(entry, locations)).rejects.toMatchObject({ code: 'EACCES' });
  contained.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }));
  await expect(resolveEntry(entry, locations)).resolves.toMatchObject({ ok: false, rule: 'missing-file' });
});
