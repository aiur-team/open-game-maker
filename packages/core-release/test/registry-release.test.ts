import { expect, it, vi } from 'vitest';

import { latestRegistryRelease, standaloneRegistryPackages } from '../src/registry-release.js';
import type { CoreReleaseSet } from '../src/release-set.js';

const repo = 'its-everdred/open-game-maker';
const old = '1'.repeat(40);
const released = '2'.repeat(40);
const oldVersion = '0.0.0-core.111111111111';
const newVersion = '0.0.0-core.222222222222';
const partialVersion = '0.0.0-core.333333333333';
const integrity = `sha512-${Buffer.alloc(64, 7).toString('base64')}`;
const set: CoreReleaseSet = {
  sha: old,
  registry: 'https://registry.npmjs.org',
  scope: '@open-game-maker',
  packages: {
    '@gm/sdk': `npm:@open-game-maker/sdk@${oldVersion}`,
    '@ogm/contracts': `npm:@open-game-maker/contracts@${oldVersion}`,
  },
};

function registry(options: { newestIntegrity?: string; partialRepo?: string } = {}) {
  return vi.fn(async (url: string | URL | Request) => {
    const path = decodeURIComponent(new URL(String(url)).pathname);
    const metadata = (coreRepo = repo, sum = integrity) => ({
      repository: { url: `git+https://github.com/${coreRepo}.git` },
      dist: { integrity: sum },
    });
    return Response.json({
      versions: {
        [oldVersion]: metadata(),
        [newVersion]: metadata(repo, options.newestIntegrity),
        ...(path.endsWith('/sdk') || options.partialRepo ? { [partialVersion]: metadata(options.partialRepo) } : {}),
      },
      time: {
        [partialVersion]: '2026-12-12T12:05:00Z',
        [newVersion]: '2026-12-12T12:04:00Z',
        [oldVersion]: '2026-12-12T12:03:00Z',
      },
    });
  });
}

it('chooses the latest verified complete release ahead of an incomplete newer release', async () => {
  const resolveCommit = vi.fn().mockResolvedValueOnce(old).mockResolvedValueOnce(released);
  const result = await latestRegistryRelease({ set, coreRepo: repo, fetchImpl: registry(), resolveCommit });

  expect(resolveCommit.mock.calls).toEqual([['111111111111'], ['222222222222']]);
  expect(result.target.sha).toBe(released);
  expect(Object.fromEntries(result.target.versions)).toEqual({ '@gm/sdk': newVersion, '@ogm/contracts': newVersion });
  expect(result.target.integrities.get('@gm/sdk')).toBe(integrity);
});

it('keeps the current version when newer packages have missing integrity or belong to a different source', async () => {
  const resolveCommit = vi.fn().mockResolvedValue(old);
  const result = await latestRegistryRelease({
    set,
    coreRepo: repo,
    fetchImpl: registry({ newestIntegrity: '', partialRepo: 'other/source' }),
    resolveCommit,
  });

  expect(resolveCommit).toHaveBeenCalledExactlyOnceWith('111111111111');
  expect(result.target.sha).toBe(old);
});

it('rejects a recorded full commit that disagrees with the published version suffix', async () => {
  const drift = { ...set, sha: `${old.slice(0, 12)}${'4'.repeat(28)}` };
  await expect(
    latestRegistryRelease({ set: drift, coreRepo: repo, fetchImpl: registry(), resolveCommit: async () => old }),
  ).rejects.toThrow('does not resolve to the recorded core commit');
});

it('reads the commit behind the letter of an all-digit core version', () => {
  const version = '0.0.0-core.g004297766747';
  const packages = standaloneRegistryPackages({
    ...set,
    sha: '004297766747'.padEnd(40, 'a'),
    packages: {
      '@gm/sdk': `npm:@open-game-maker/sdk@${version}`,
      '@ogm/contracts': `npm:@open-game-maker/contracts@${version}`,
    },
  });
  expect(packages.get('@gm/sdk')?.version).toBe(version);
});

it('rejects drifted aliases before fetching a package', async () => {
  const fetchImpl = registry();
  const drift = { ...set, packages: { ...set.packages, '@gm/sdk': `npm:@open-game-maker/sdk@${newVersion}` } };
  await expect(
    latestRegistryRelease({
      set: drift,
      coreRepo: repo,
      fetchImpl,
      resolveCommit: async () => null,
    }),
  ).rejects.toThrow('does not name an exact release');
  expect(fetchImpl).not.toHaveBeenCalled();
});
