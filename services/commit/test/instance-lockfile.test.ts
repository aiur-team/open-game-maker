import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { resolveInstanceLockImporter } from '../src/ops/instance-lock-resolve.js';
import {
  addInstanceLockImporter,
  mergeInstanceLockImporter,
  MissingInstanceResolutionError,
} from '../src/ops/instance-lockfile.js';

const archive = 'vendor/core/123456789abc/gm-sdk.tgz';
const sdk = `file:../../${archive}`;
const sdkVersion = `file:${archive}(vite@8.3.5)`;
const folder = 'games/new-game';
const manifest = JSON.stringify({ dependencies: { '@gm/sdk': sdk }, devDependencies: { vite: '8.3.5' } });
const importer = {
  dependencies: { '@gm/sdk': { specifier: sdk, version: sdkVersion } },
  devDependencies: { vite: { specifier: '8.3.5', version: '8.3.5' } },
};
const base = {
  lockfileVersion: '9.0',
  settings: { autoInstallPeers: true, excludeLinksFromLockfile: false },
  importers: { '.': {}, 'games/old-game': importer },
  packages: {
    [`@gm/sdk@file:${archive}`]: { peerDependencies: { vite: '*' } },
    'vite@8.3.5': {},
  },
  snapshots: {
    [`@gm/sdk@${sdkVersion}`]: { dependencies: { vite: '8.3.5' } },
    'vite@8.3.5': {},
  },
};

const lockText = (value: unknown) => stringify(value, { lineWidth: 0 });

describe('instance game lockfile', () => {
  it('copies the complete peer-qualified importer without rewriting any existing lockfile bytes', () => {
    const original = lockText(base);
    const result = addInstanceLockImporter(original, folder, manifest);
    const updated = parse(result);
    expect(updated.importers[folder]).toEqual(importer);
    delete updated.importers[folder];
    expect(updated).toEqual(base);
    // The new importer sorts before the old one; joining the untouched lockfile slices recovers the original.
    const start = result.indexOf(`  ${folder}:\n`);
    const end = result.indexOf('  games/old-game:\n');
    expect(result.slice(0, start) + result.slice(end)).toBe(original);
  });

  it('requires a complete dependency-set match, so peers cannot be mixed between unrelated importers', () => {
    const { importers, ...rest } = base;
    const changed = {
      ...rest,
      importers: {
        ...importers,
        'games/old-game': {
          ...importer,
          devDependencies: { ...importer.devDependencies, vitest: { specifier: '5.0.5', version: '5.0.5' } },
        },
      },
    };
    expect(() => addInstanceLockImporter(lockText(changed), folder, manifest)).toThrow(MissingInstanceResolutionError);
  });

  it('refuses duplicate importers and unpinned workspace dependencies', () => {
    expect(() => addInstanceLockImporter(lockText(base), 'games/old-game', manifest)).toThrow('already exists');
    expect(() => addInstanceLockImporter(lockText(base), folder, '{"dependencies":{"@gm/sdk":"workspace:*"}}')).toThrow(
      'unsupported',
    );
  });
});

describe('instance game dependency resolution', () => {
  it('merges only the generated dependency closure and retains existing resolutions', () => {
    const original = {
      ...base,
      importers: { '.': {} },
      packages: { 'unrelated@1.0.0': {} },
      snapshots: { 'unrelated@1.0.0': {} },
    };
    const resolved = {
      ...base,
      importers: { '.': {}, [folder]: importer },
      packages: { ...base.packages, 'unused@1.0.0': {} },
      snapshots: { ...base.snapshots, 'unused@1.0.0': {} },
    };
    expect(parse(mergeInstanceLockImporter(lockText(original), lockText(resolved), folder, manifest))).toEqual({
      ...original,
      importers: { '.': {}, [folder]: importer },
      packages: { ...original.packages, ...base.packages },
      snapshots: { ...original.snapshots, ...base.snapshots },
    });
    const optional = { ...resolved, snapshots: { ...resolved.snapshots, 'vite@8.3.5': { optional: true } } };
    const existing = {
      ...original,
      packages: { ...original.packages, 'vite@8.3.5': {} },
      snapshots: { ...original.snapshots, 'vite@8.3.5': {} },
    };
    expect(
      parse(mergeInstanceLockImporter(lockText(existing), lockText(optional), folder, manifest)).snapshots[
        'vite@8.3.5'
      ],
    ).toEqual({});
    const conflicting = {
      ...original,
      packages: { ...original.packages, 'vite@8.3.5': { resolution: { integrity: 'different' } } },
    };
    expect(() => mergeInstanceLockImporter(lockText(conflicting), lockText(resolved), folder, manifest)).toThrow(
      'conflicts',
    );
    const foreignSource = {
      ...resolved,
      packages: { ...resolved.packages, 'vite@8.3.5': { resolution: { tarball: 'https://example.invalid/pkg.tgz' } } },
    };
    expect(() => mergeInstanceLockImporter(lockText(original), lockText(foreignSource), folder, manifest)).toThrow(
      'unsupported existing lockfile package resolution',
    );
  });

  it('resolves a new vendored core archive via pnpm before returning the merged lockfile', async () => {
    const work = await mkdtemp(join(tmpdir(), 'ogm-lockfile-test-'));
    try {
      const src = join(work, 'package');
      await mkdir(src);
      await writeFile(
        join(src, 'package.json'),
        JSON.stringify({ name: '@gm/sdk', version: '0.0.0-core.123456789abc' }),
      );
      const tar = join(work, 'gm-sdk.tgz');
      execFileSync('tar', ['-czf', tar, '-C', work, 'package']);
      const lock = { lockfileVersion: '9.0', settings: base.settings, importers: { '.': {} } };
      const packageJson = JSON.stringify({ name: '@game/new-game', dependencies: { '@gm/sdk': sdk } });
      const result = parse(
        await resolveInstanceLockImporter(lockText(lock), folder, packageJson, [
          { path: archive, content: await readFile(tar) },
        ]),
      );
      expect(result.importers).toEqual({
        '.': {},
        [folder]: { dependencies: { '@gm/sdk': { specifier: sdk, version: `file:${archive}` } } },
      });
      expect(result.packages[`@gm/sdk@file:${archive}`].resolution.integrity).toMatch(/^sha512-/u);
      expect(result.snapshots[`@gm/sdk@file:${archive}`]).toEqual({});
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }, 120_000);
});
