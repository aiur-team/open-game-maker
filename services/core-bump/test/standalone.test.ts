import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  coreReleaseSetText,
  DEFAULT_SCOPE,
  integrityOf,
  MANAGED_END,
  MANAGED_START,
  registryProfile,
  releasedSpecifier,
} from '@ogm/core-release';
import { expect, it, vi } from 'vitest';

import type { RunCommand } from '../src/bump.js';
import type { InstanceGitHub } from '../src/github.js';
import { runPass } from '../src/run.js';
import { NEW, OLD, TOKEN, workRoot, type Call } from './harness.js';

const repo = 'its-everdred/standalone-fixture';
const sources = ['@gm/sdk', '@ogm/contracts'];
const profile = registryProfile({ scope: DEFAULT_SCOPE });
const oldVersion = `0.0.0-core.${OLD.slice(0, 12)}`;
const newVersion = `0.0.0-core.${NEW.slice(0, 12)}`;
const oldVersions = new Map(sources.map((source) => [source, oldVersion]));
const newVersions = new Map(sources.map((source) => [source, newVersion]));
const oldSet = coreReleaseSetText({ sha: OLD, profile, versions: oldVersions });
const amounts = (byte: number) =>
  new Map(sources.map((source) => [source, `sha512-${Buffer.alloc(64, byte).toString('base64')}`]));
const oldIntegrity = amounts(1);
const newIntegrity = amounts(2);

function manifest(version: string) {
  return {
    name: 'standalone-fixture',
    private: true,
    dependencies: Object.fromEntries(sources.map((source) => [source, releasedSpecifier(source, version, profile)])),
  };
}

function lockfile(version: string, integrity: Map<string, string>) {
  const destinations = sources.map((source) => `${profile.scope}/${source.split('/')[1]}@${version}`);
  return JSON.stringify({
    lockfileVersion: '9.0',
    importers: {
      '.': {
        dependencies: Object.fromEntries(
          sources.map((source, index) => [
            source,
            {
              specifier: manifest(version).dependencies[source],
              version: destinations[index],
            },
          ]),
        ),
      },
    },
    packages: Object.fromEntries(
      sources.map((source, index) => [
        destinations[index],
        {
          resolution: { integrity: integrity.get(source) },
        },
      ]),
    ),
  });
}

function fixture(
  options: {
    registry?: string;
    conflictingPin?: boolean;
    badLock?: boolean;
    extraFile?: boolean;
    reused?: boolean;
    staleBranch?: boolean;
  } = {},
) {
  const createPull = vi.fn().mockResolvedValue({ number: 1, url: 'https://example.test/fixture/1' });
  const github: InstanceGitHub = {
    async defaultBranch() {
      return 'main';
    },
    async readFile(_repo, path) {
      if (path === 'gm.manifest.json') return '{"id":"fixture"}';
      if (path === 'vendor/core-packages.json') return options.registry ?? oldSet;
      if (path === 'vendor/core.json' && options.conflictingPin) return JSON.stringify({ core: { sha: OLD } });
      return null;
    },
    async openPullWithPrefix() {
      return null;
    },
    createPull,
    async botIdentity() {
      return { name: 'bot', email: 'bot@example.test' };
    },
    async installationToken() {
      return TOKEN;
    },
  };
  const calls: Call[] = [];
  const run: RunCommand = async (file, args, commandOptions) => {
    calls.push({ file, args, options: commandOptions });
    const result = { code: 0, stdout: '', stderr: '' };
    const dir = commandOptions.cwd;
    if (file === 'git' && args[0] === 'clone') {
      const clone = args.at(-1)!;
      await mkdir(join(clone, 'vendor'), { recursive: true });
      await writeFile(join(clone, 'gm.manifest.json'), '{"id":"fixture"}');
      await writeFile(join(clone, 'vendor/core-packages.json'), oldSet);
      await writeFile(join(clone, 'package.json'), JSON.stringify(manifest(oldVersion)));
      await writeFile(join(clone, 'pnpm-lock.yaml'), lockfile(oldVersion, oldIntegrity));
      await writeFile(
        join(clone, '.npmrc'),
        `${MANAGED_START}\n${profile.scope}:registry=${profile.registry}\n${MANAGED_END}\n`,
      );
    } else if (file === 'pnpm') {
      expect(args).toEqual(['install', '--lockfile-only', '--ignore-scripts', '--ignore-pnpmfile']);
      expect(commandOptions.env.OGM_CORE_BUMP_GIT_TOKEN).toBeUndefined();
      expect(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).dependencies).toEqual(
        manifest(newVersion).dependencies,
      );
      await writeFile(join(dir, 'pnpm-lock.yaml'), lockfile(newVersion, options.badLock ? oldIntegrity : newIntegrity));
    } else if (file === 'git' && args[0] === 'ls-remote') {
      return { ...result, stdout: options.reused ? `${NEW}\trefs/heads/core-bump/${NEW.slice(0, 12)}\n` : '' };
    } else if (file === 'git' && args[0] === 'diff' && options.staleBranch) {
      return { ...result, code: 1 };
    } else if (file === 'git' && args[0] === 'status') {
      const changes = ' M package.json\0 M pnpm-lock.yaml\0 M vendor/core-packages.json\0';
      return { ...result, stdout: options.extraFile ? `${changes}?? assets-local/fixture\0` : changes };
    }
    return result;
  };
  return { github, calls, createPull, run };
}

async function pass(fixtureRun: ReturnType<typeof fixture>, current = false) {
  const root = await workRoot();
  try {
    return await runPass({
      repos: [repo],
      coreRepo: 'its-everdred/open-game-maker',
      coreBranch: 'main',
      targetSha: '3'.repeat(40),
      workRoot: root,
      github: fixtureRun.github,
      run: fixtureRun.run,
      async selectRegistryRelease(set) {
        expect(set.sha).toBe(OLD);
        return {
          currentIntegrities: oldIntegrity,
          target: {
            sha: current ? OLD : NEW,
            versions: current ? oldVersions : newVersions,
            integrities: current ? oldIntegrity : newIntegrity,
          },
        };
      },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

it('uses a verified standalone release instead of core HEAD and writes one matching PR', async () => {
  const cacheHome = join(tmpdir(), 'core-bump-fixture-cache');
  vi.stubEnv('COREPACK_HOME', undefined);
  vi.stubEnv('XDG_CACHE_HOME', cacheHome);
  const f = fixture();
  const outcome = await pass(f).finally(() => vi.unstubAllEnvs());
  expect(outcome[0]).toMatchObject({ action: 'opened', pin: NEW, branch: `core-bump/${NEW.slice(0, 12)}` });
  expect(f.calls.find(({ file }) => file === 'pnpm')?.options.env.COREPACK_HOME).toBe(
    join(cacheHome, 'node', 'corepack'),
  );
  expect(f.createPull).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      repo,
      head: `core-bump/${NEW.slice(0, 12)}`,
      body: expect.stringContaining('vendor/core-packages.json'),
    }),
  );
  expect(f.calls.some(({ file }) => file === 'bash')).toBe(false);
  expect(f.calls.find(({ args }) => args[0] === 'add')?.args).toEqual([
    'add',
    '--all',
    '--',
    'package.json',
    'pnpm-lock.yaml',
    'vendor/core-packages.json',
  ]);
});

it('opens no duplicate when the already verified release is still the latest', async () => {
  const f = fixture();
  expect(await pass(f, true)).toEqual([{ repo, action: 'current', pin: OLD }]);
  expect(f.calls).toHaveLength(0);
  expect(f.createPull).not.toHaveBeenCalled();
});

it.each([
  [{ conflictingPin: true }, 'two core pins'],
  [{ badLock: true }, 'does not have the released version and integrity'],
  [{ extraFile: true }, 'outside its package, lock and pin files'],
  [{ reused: true, staleBranch: true }, 'verify existing bump tree failed'],
] as const)('refuses a standalone bump before pushing or opening a PR when %j', async (options, error) => {
  const f = fixture(options);
  expect((await pass(f))[0]).toMatchObject({ action: 'error', message: expect.stringContaining(error) });
  expect(f.calls.some(({ file, args }) => file === 'git' && args[0] === 'push')).toBe(false);
  expect(f.createPull).not.toHaveBeenCalled();
});

it('only reuses a stranded standalone branch after verifying its staged tree', async () => {
  const f = fixture({ reused: true });
  expect((await pass(f))[0]).toMatchObject({ action: 'opened', pin: NEW });
  expect(f.calls.some(({ args }) => args.join(' ') === 'diff --cached --quiet FETCH_HEAD --')).toBe(true);
  expect(f.calls.some(({ args }) => args[0] === 'push')).toBe(false);
  expect(f.createPull).toHaveBeenCalledOnce();
});

it('moves a standalone vendored inventory and lock using its existing build script without the install token', async () => {
  const root = await workRoot();
  const createPull = vi.fn().mockResolvedValue({ number: 1, url: 'https://example.test/fixture/1' });
  const gitHub: InstanceGitHub = {
    ...fixture().github,
    createPull,
    async readFile(_repo, path) {
      if (path === 'gm.manifest.json') return '{"id":"fixture"}';
      if (path === 'vendor/core.json') return JSON.stringify({ core: { sha: OLD } });
      return null;
    },
  };

  async function writeVendor(dir: string, sha: string) {
    const folder = `vendor/core/${sha.slice(0, 12)}`;
    await mkdir(join(dir, folder), { recursive: true });
    const source = '@gm/sdk';
    const file = `${folder}/sdk.tgz`;
    const bytes = Buffer.from(`fixture archive ${sha}`);
    const entry = {
      bytes: bytes.length,
      file,
      integrity: integrityOf(bytes),
      version: `0.0.0-core.${sha.slice(0, 12)}`,
    };
    const inventory = JSON.stringify({ v: 1, core: { sha, packages: { [source]: entry } } });
    const specifier = `file:${file}`;
    await writeFile(join(dir, file), bytes);
    await writeFile(join(dir, folder, 'core.json'), inventory);
    await writeFile(join(dir, 'vendor/core.json'), inventory);
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { [source]: specifier } }));
    await writeFile(
      join(dir, 'pnpm-lock.yaml'),
      JSON.stringify({
        lockfileVersion: '9.0',
        importers: { '.': { dependencies: { [source]: { specifier, version: specifier } } } },
        packages: {
          [`${source}@${specifier}`]: {
            version: entry.version,
            resolution: { tarball: specifier, integrity: entry.integrity },
          },
        },
      }),
    );
  }

  const run: RunCommand = async (file, args, options) => {
    if (file === 'git' && args[0] === 'clone') {
      const dir = args.at(-1)!;
      await mkdir(join(dir, 'scripts'), { recursive: true });
      await writeFile(join(dir, 'scripts/bump-core.sh'), '# fake script\n');
      await writeFile(join(dir, 'gm.manifest.json'), '{"id":"fixture"}');
      await writeVendor(dir, OLD);
    } else if (file === 'bash') {
      expect(args).toEqual(['scripts/bump-core.sh', NEW]);
      expect(options.env.OGM_CORE_BUMP_GIT_TOKEN).toBeUndefined();
      await writeVendor(options.cwd, NEW);
    }
    const folder = `vendor/core/${NEW.slice(0, 12)}`;
    const changes = ` M package.json\0 M pnpm-lock.yaml\0 M vendor/core.json\0?? ${folder}/sdk.tgz\0?? ${folder}/core.json\0`;
    return { code: 0, stdout: args[0] === 'status' ? changes : '', stderr: '' };
  };

  try {
    expect(
      (
        await runPass({
          repos: [repo],
          coreRepo: repo,
          coreBranch: 'main',
          targetSha: NEW,
          workRoot: root,
          github: gitHub,
          run,
        })
      )[0],
    ).toMatchObject({ action: 'opened', pin: NEW });
    expect(createPull).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ body: expect.stringContaining('vendor/core.json') }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
