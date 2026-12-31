import { execFile as exec } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

import { diagnose } from '../src/diagnose.js';
import { DEFAULT_SCOPE, registryProfile } from '../src/profile.js';
import { integrityOf } from '../src/publish.js';
import { coreVersion } from '../src/version.js';
import { coreReleaseSetText, releasedSpecifier } from '../src/release-set.js';
import { verifyStandaloneVendoredLock } from '../src/standalone-lock.js';
import { applySwitch, planSwitch } from '../src/switch.js';

const execFile = promisify(exec);
const { packageManager } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
  packageManager: string;
};
const sources = ['@gm/sdk', '@ogm/contracts'];
const old = '1'.repeat(40);
const next = '2'.repeat(40);
const oldVersion = '0.0.0-core.111111111111';
const nextVersion = '0.0.0-core.222222222222';
const profile = registryProfile({ scope: DEFAULT_SCOPE });

function runPnpm(dir: string, args: string[]) {
  // Some runners place TMPDIR inside the workspace. Each fixture owns its lockfile.
  return execFile('pnpm', ['--ignore-workspace', ...args], { cwd: dir });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function pack(dir: string, path: string, name: string, version: string): Promise<Buffer> {
  const stage = await mkdtemp(join(dir, 'pack-'));
  try {
    const packageDir = join(stage, 'package');
    await mkdir(packageDir);
    await writeJson(join(packageDir, 'package.json'), { name, version, type: 'module', exports: './index.js' });
    await writeFile(join(packageDir, 'index.js'), `export default ${JSON.stringify(version)};\n`);
    await execFile('tar', ['-czf', path, '-C', stage, 'package']);
    return await readFile(path);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function writeGame(dir: string, dependencies: Record<string, string>): Promise<void> {
  await writeJson(join(dir, 'gm.manifest.json'), { id: 'fixture' });
  await writeJson(join(dir, 'package.json'), {
    name: 'standalone-fixture',
    private: true,
    type: 'module',
    // Pin the package manager for the temporary game's standalone install.
    packageManager,
    dependencies,
    scripts: { build: 'node build.mjs' },
  });
  await writeFile(
    join(dir, 'build.mjs'),
    "import sdk from '@gm/sdk';\nimport contracts from '@ogm/contracts';\nconsole.log(sdk, contracts);\n",
  );
}

it.each([
  [old, oldVersion],
  /* A merge commit CI could not verify: all digits after a leading 0 (#4021). */
  ['004297766747fb2e2a424099d8f4ad04925b8ccb', coreVersion('0.0.0', '004297766747fb2e2a424099d8f4ad04925b8ccb')],
])(
  'verifies and builds a standalone vendored closure of core %s',
  async (old, oldVersion) => {
    const dir = await mkdtemp(join(tmpdir(), 'vendored-core-fixture-'));
    try {
      const relative = `vendor/core/${old.slice(0, 12)}`;
      await mkdir(join(dir, relative), { recursive: true });
      const paths = [`${relative}/sdk.tgz`, `${relative}/contracts.tgz`];
      const archives = await Promise.all(
        paths.map(async (file, index) => {
          const source = sources[index]!;
          const bytes = await pack(dir, join(dir, file), source, oldVersion);
          return [source, { file, integrity: integrityOf(bytes), bytes: bytes.length, version: oldVersion }] as const;
        }),
      );
      const pin = { v: 1, core: { sha: old, packages: Object.fromEntries(archives) } };
      await writeJson(join(dir, 'vendor/core.json'), pin);
      await writeJson(join(dir, relative, 'core.json'), pin);
      await writeGame(dir, Object.fromEntries(sources.map((source, index) => [source, `file:${paths[index]}`])));
      await runPnpm(dir, [
        'install',
        '--offline',
        '--lockfile-only',
        '--ignore-scripts',
        '--store-dir',
        join(dir, '.store'),
      ]);

      await verifyStandaloneVendoredLock(dir, old);
      await runPnpm(dir, [
        'install',
        '--offline',
        '--frozen-lockfile',
        '--ignore-scripts',
        '--store-dir',
        join(dir, '.store'),
      ]);
      expect((await runPnpm(dir, ['run', 'build'])).stdout).toContain(`${oldVersion} ${oldVersion}`);
      await writeFile(join(dir, paths[0]!), 'different bytes');
      await expect(verifyStandaloneVendoredLock(dir, old)).rejects.toThrow('integrity does not match the bytes');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  90_000,
);

it('checks an instance package against its own archive, and lets none stand in for the engine', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vendored-instance-fixture-'));
  try {
    const core = `vendor/core/${old.slice(0, 12)}`;
    const instance = `vendor/instance/${next.slice(0, 12)}`;
    for (const folder of [core, instance]) await mkdir(join(dir, folder), { recursive: true });
    const file = `${core}/sdk.tgz`;
    const bytes = await pack(dir, join(dir, file), '@gm/sdk', oldVersion);
    const entry = { file, integrity: integrityOf(bytes), bytes: bytes.length, version: oldVersion };
    const pin = { v: 1, core: { sha: old, packages: { '@gm/sdk': entry } } };
    for (const path of ['vendor/core.json', `${core}/core.json`]) await writeJson(join(dir, path), pin);
    const example = `${instance}/gm-pack-example.tgz`;
    await pack(dir, join(dir, example), '@gm/pack-example', '0.0.0-instance.222222222222');
    const lockWith = async (dependencies: Record<string, string>) => {
      await writeGame(dir, dependencies);
      await rm(join(dir, 'pnpm-lock.yaml'), { force: true });
      await runPnpm(dir, ['install', '--offline', '--lockfile-only', '--store-dir', join(dir, '.store')]);
    };
    await lockWith({ '@gm/sdk': `file:${file}`, '@gm/pack-example': `file:${example}` });
    await verifyStandaloneVendoredLock(dir, old);
    await writeFile(join(dir, example), 'different bytes');
    await expect(verifyStandaloneVendoredLock(dir, old)).rejects.toThrow('integrity does not match the bytes');

    await pack(dir, join(dir, `${instance}/gm-sdk.tgz`), '@gm/sdk', '0.0.0-instance.222222222222');
    await lockWith({ '@gm/sdk': `file:${instance}/gm-sdk.tgz` });
    await expect(verifyStandaloneVendoredLock(dir, old)).rejects.toThrow('must point to tarballs under vendor/core/');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 90_000);

it('switches prior registry aliases and verifies a frozen offline build from freshly seeded package bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'registry-core-fixture-'));
  const packages = new Map<string, Buffer>();
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? '');
    const slug = path.split('/').at(-1) ?? '';
    const bytes = packages.get(slug.replace(/\.tgz$/, ''));
    if (!bytes) {
      response.writeHead(404).end();
      return;
    }
    if (path.endsWith('.tgz')) {
      response.end(bytes);
      return;
    }
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fixture registry did not bind');
    const name = `@open-game-maker/${slug}`;
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        name,
        'dist-tags': { latest: nextVersion },
        versions: {
          [nextVersion]: {
            name,
            version: nextVersion,
            dist: { integrity: integrityOf(bytes), tarball: `http://127.0.0.1:${address.port}/${slug}.tgz` },
          },
        },
      }),
    );
  });
  try {
    await mkdir(join(dir, 'vendor'));
    const before = new Map(sources.map((source) => [source, oldVersion]));
    await writeFile(
      join(dir, 'vendor/core-packages.json'),
      coreReleaseSetText({ sha: old, profile, versions: before }),
    );
    await writeGame(
      dir,
      Object.fromEntries(sources.map((source) => [source, releasedSpecifier(source, oldVersion, profile)])),
    );
    const target = new Map(sources.map((source) => [source, nextVersion]));
    await applySwitch(await planSwitch({ dir, profile, versions: target, coreSha: next }));
    expect(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).dependencies['@gm/sdk']).toContain(
      nextVersion,
    );

    const checksums = new Map<string, string>();
    for (const source of sources) {
      const slug = source.split('/')[1]!;
      const bytes = await pack(dir, join(dir, `${slug}.tgz`), `@open-game-maker/${slug}`, nextVersion);
      packages.set(slug, bytes);
      checksums.set(source, integrityOf(bytes));
    }
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fixture registry did not bind');
    const rc = join(dir, '.npmrc');
    const original = await readFile(rc, 'utf8');
    const store = join(dir, '.store');
    // The release set still uses the production profile. Only pnpm's fixture transport is local.
    await writeFile(rc, original.replace(profile.registry, `http://127.0.0.1:${address.port}`));
    await runPnpm(dir, ['install', '--lockfile-only', '--ignore-scripts', '--store-dir', store]);
    await runPnpm(dir, ['fetch', '--frozen-lockfile', '--ignore-scripts', '--store-dir', store]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await writeFile(rc, original);

    const report = await diagnose({ dir, verifiedRegistryIntegrity: checksums });
    expect(report.findings).toEqual([]);
    await runPnpm(dir, ['install', '--offline', '--frozen-lockfile', '--ignore-scripts', '--store-dir', store]);
    expect((await runPnpm(dir, ['run', 'build'])).stdout).toContain(`${nextVersion} ${nextVersion}`);

    checksums.set('@gm/sdk', checksums.get('@ogm/contracts')!);
    expect((await diagnose({ dir, verifiedRegistryIntegrity: checksums })).findings).toEqual([
      expect.objectContaining({ code: 'standalone-lock-invalid' }),
    ]);
    await rm(join(dir, 'pnpm-lock.yaml'));
    expect((await diagnose({ dir, verifiedRegistryIntegrity: checksums })).findings).toEqual([
      expect.objectContaining({
        code: 'standalone-lock-invalid',
        detail: expect.stringContaining('committed pnpm-lock.yaml'),
      }),
    ]);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
