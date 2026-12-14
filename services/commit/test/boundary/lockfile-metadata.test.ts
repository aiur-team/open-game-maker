import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { verifiedLockfileMetadata } from '../../src/boundary/lockfile-metadata.js';

it('only trusts registry-confirmed package digests and the exact public metadata line', async () => {
  const integrity = `sha512-${createHash('sha512').update('package').digest('base64')}`;
  const deprecated = 'Contact maintainer@example.org for support';
  const base = stringify({ packages: {} });
  const head = stringify({ packages: { 'example@1.0.0': { resolution: { integrity }, deprecated } } });
  const lines = head.split('\n');
  const line = lines.findIndex((entry) => entry.includes('maintainer@example.org'));
  const position = lines[line]!.indexOf('maintainer@example.org');
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ name: 'example', version: '1.0.0', deprecated, dist: { integrity } })),
  );
  const verified = await verifiedLockfileMetadata(base, head, fetcher as typeof fetch);
  expect(verified.integrities).toEqual(new Set([integrity]));
  expect(verified.complete).toBe(true);
  expect(verified.unavailable).toBe(false);
  expect(verified.emailMatches).toEqual(new Set([`${line + 1}:${position}:maintainer@example.org`]));
  expect(fetcher).toHaveBeenCalledWith(
    'https://registry.npmjs.org/example/1.0.0',
    expect.objectContaining({ redirect: 'error' }),
  );
  const forged = vi.fn(
    async () =>
      new Response(JSON.stringify({ name: 'example', version: '1.0.0', deprecated, dist: { integrity: 'different' } })),
  );
  expect(await verifiedLockfileMetadata(base, head, forged as typeof fetch)).toEqual({
    integrities: new Set(),
    emailMatches: new Set(),
    complete: false,
    unavailable: false,
  });
  const unavailable = vi.fn(async () => {
    throw new Error('offline');
  });
  expect(await verifiedLockfileMetadata(base, head, unavailable as typeof fetch)).toEqual({
    integrities: new Set(),
    emailMatches: new Set(),
    complete: false,
    unavailable: true,
  });
  const missingIntegrity = stringify({ packages: { 'example@1.0.0': { resolution: {} } } });
  expect((await verifiedLockfileMetadata(base, missingIntegrity, fetcher as typeof fetch)).complete).toBe(false);
  const unexpectedTarball = stringify({
    packages: { 'example@1.0.0': { resolution: { integrity, tarball: 'http://127.0.0.1/private' } } },
  });
  expect((await verifiedLockfileMetadata(base, unexpectedTarball, fetcher as typeof fetch)).complete).toBe(false);
  const reusedBase = stringify({ packages: { 'old@1.0.0': { resolution: { integrity } } } });
  const reusedHead = stringify({
    packages: { 'old@1.0.0': { resolution: { integrity } }, 'other@1.0.0': { resolution: { integrity } } },
  });
  expect((await verifiedLockfileMetadata(reusedBase, reusedHead, unavailable as typeof fetch)).complete).toBe(false);
});
