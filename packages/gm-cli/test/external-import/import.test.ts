import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { artifactDigest, copyArtifact } from '../../src/external-import/artifact.js';
import { removePrivateTree } from '../../src/external-import/cleanup.js';
import { buildImport, forkImport, inspectImportStatus, readImportStatus } from '../../src/external-import/import.js';
import { parseRecipe } from '../../src/external-import/recipe.js';
import { createImportSandbox } from '../../src/external-import/sandbox.js';
import { tempDir } from '../helpers.js';

const digest = (content: string) => createHash('sha256').update(content).digest('hex');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args], {
    encoding: 'utf8',
  }).trim();

function fixture() {
  const root = tempDir('ogm-import-');
  writeFileSync(join(root, 'package.json'), '{"type":"commonjs"}');
  const upstream = join(root, 'upstream');
  const destination = join(root, 'imported');
  const bin = join(root, 'sandbox-bin');
  mkdirSync(bin);
  copyFileSync('/usr/bin/env', join(bin, 'codex'));
  writeFileSync(
    join(bin, 'sandbox'),
    `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const config = fs.readFileSync(process.env.CODEX_HOME + '/config.toml', 'utf8');
if (args[0] !== '-P' || !args.includes('--sandbox-state-disable-network') ||
    !config.includes('":slash_tmp" = "deny"') ||
    !config.includes(JSON.stringify(process.cwd()) + ' = "write"') ||
    !config.includes(JSON.stringify(path.join(process.cwd(), '.git')) + ' = "deny"') ||
    !config.includes(JSON.stringify(process.env.TMPDIR + '/codex') + ' = "read"') ||
    process.env.GH_TOKEN) process.exit(94);
const split = args.indexOf('--');
if (split < 0) process.exit(95);
const result = spawnSync(args[split + 1], args.slice(split + 2), {stdio: 'ignore'});
process.exit(result.status ?? 1);
`,
  );
  chmodSync(join(bin, 'codex'), 0o755);
  chmodSync(join(bin, 'sandbox'), 0o755);
  writeFileSync(
    join(bin, 'git'),
    `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === '-C' && args[1] === ${JSON.stringify(root)} && args.includes('--show-toplevel')) process.exit(128);
const result = spawnSync('/usr/bin/git', args, {stdio: 'inherit'});
process.exit(result.status ?? 1);
`,
  );
  chmodSync(join(bin, 'git'), 0o755);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: root };
  const options = { sandboxBinary: join(bin, 'codex') };
  mkdirSync(upstream);
  git(upstream, 'init', '-q', '-b', 'main');
  writeFileSync(join(upstream, '.gitignore'), 'dist/\n');
  writeFileSync(join(upstream, 'LICENSE'), 'fixture license\n');
  const adapterLock = JSON.stringify({ name: 'fixture-adapter', version: '1.0.0', revision: 'a'.repeat(40) });
  writeFileSync(join(upstream, 'adapter.lock'), adapterLock);
  writeFileSync(join(upstream, 'original.txt'), 'original layout\n');
  git(upstream, 'add', '.');
  git(upstream, 'commit', '-qm', 'Initial upstream');
  const first = git(upstream, 'rev-parse', 'HEAD');
  writeFileSync(join(upstream, 'original.txt'), 'updated original layout\n');
  git(upstream, 'commit', '-qam', 'Update upstream');
  const revision = git(upstream, 'rev-parse', 'HEAD');
  const bare = join(root, 'remote.git');
  execFileSync('git', ['clone', '--quiet', '--bare', upstream, bare]);

  const recipe = parseRecipe({
    version: 1,
    upstream: { repository: 'example/original', revision },
    engine: { name: 'fixture', version: '1.0.0', toolchain: 'node fixture' },
    adapter: {
      name: 'fixture-adapter',
      version: '1.0.0',
      revision: 'a'.repeat(40),
      evidence: { path: 'adapter.lock', sha256: digest(adapterLock) },
    },
    licenses: [{ path: 'LICENSE', sha256: digest('fixture license\n'), description: 'fixture source license' }],
    capabilities: [{ name: 'pause', status: 'unknown', evidence: 'not tested' }],
    build: {
      install: [{ command: process.execPath, args: ['-e', 'process.exit(0)'] }],
      build: [
        {
          command: process.execPath,
          args: [
            '-e',
            "require('fs').mkdirSync('dist'); require('fs').chmodSync('dist',0o755); require('fs').writeFileSync('dist/result.txt', process.env.GH_TOKEN || 'built'); require('fs').chmodSync('dist/result.txt',0o644)",
          ],
        },
      ],
      artifact: 'dist',
    },
  });
  const createFork = vi.fn(async () => ({ fullName: 'maker/original', parent: 'example/original', fork: true }));
  const cloneFork = vi.fn(async (_repository: string, checkout: string) => {
    execFileSync('git', ['clone', '--quiet', '--no-checkout', bare, checkout]);
    git(checkout, 'remote', 'set-url', 'origin', 'https://github.com/maker/original.git');
  });
  const fetchFork = vi.fn(async (_repository: string, checkout: string) => {
    git(
      checkout,
      'fetch',
      '--quiet',
      '--prune',
      '--no-tags',
      bare,
      '+refs/heads/*:refs/remotes/origin/*',
      '+refs/tags/*:refs/ogm-fork-tags/*',
    );
  });
  const fetchUpstream = vi.fn(async (_repository: string, checkout: string) => {
    if (!git(checkout, 'remote').split('\n').includes('upstream'))
      git(checkout, 'remote', 'add', 'upstream', 'https://github.com/example/original.git');
    git(
      checkout,
      'fetch',
      '--quiet',
      '--prune',
      '--no-tags',
      upstream,
      '+refs/heads/*:refs/remotes/upstream/*',
      '+refs/tags/*:refs/ogm-upstream-tags/*',
    );
  });
  return {
    root,
    destination,
    upstream,
    bare,
    bin,
    env,
    options,
    recipe,
    revision,
    first,
    createFork,
    cloneFork,
    fetchFork,
    fetchUpstream,
  };
}

describe('external game import', () => {
  it('forks a pinned original history and records the independently built artifact', async () => {
    const f = fixture();
    await forkImport(f.recipe, 'maker', f.destination, f);
    expect(f.createFork).toHaveBeenCalledWith('example/original', 'maker');
    expect(git(f.destination, 'rev-parse', 'HEAD')).toBe(f.revision);
    expect(git(f.destination, 'merge-base', '--is-ancestor', f.first, 'HEAD')).toBe('');
    expect(readFileSync(join(f.destination, 'original.txt'), 'utf8')).toBe('updated original layout\n');
    expect(readImportStatus(f.destination)).toMatchObject({
      status: 'forked',
      upstream: { repository: 'example/original', revision: f.revision },
      fork: { repository: 'maker/original', head: f.revision },
    });

    const built = await buildImport(f.destination, { ...f.env, GH_TOKEN: 'secret-fixture' }, f.options);
    expect(readFileSync(join(f.destination, 'dist/result.txt'), 'utf8')).toBe('built');
    expect(built).toMatchObject({
      status: 'built',
      sourceRevision: f.revision,
      adapter: { revision: 'a'.repeat(40) },
      artifact: { path: 'dist', algorithm: 'sha256-tree-v2', sha256: digest('d:1:.:493:f:10:result.txt:5:420:built') },
      capabilities: [{ name: 'pause', status: 'unknown' }],
    });
    expect(readImportStatus(f.destination)).toEqual(built);
  });

  it('refuses a mismatched fork parent before cloning', async () => {
    const f = fixture();
    f.createFork.mockResolvedValueOnce({ fullName: 'maker/original', parent: 'other/source', fork: true });
    await expect(forkImport(f.recipe, 'maker', f.destination, f)).rejects.toThrow('fork does not match');
    expect(f.cloneFork).not.toHaveBeenCalled();
  });

  it('refuses an existing checkout before requesting a fork', async () => {
    const f = fixture();
    mkdirSync(f.destination);
    await expect(forkImport(f.recipe, 'maker', f.destination, f)).rejects.toThrow('already exists');
    expect(f.createFork).not.toHaveBeenCalled();
  });

  it('refuses a pin outside the fork history', async () => {
    const f = fixture();
    const wrong = { ...f.recipe, upstream: { ...f.recipe.upstream, revision: 'f'.repeat(40) } };
    await expect(forkImport(wrong, 'maker', f.destination, f)).rejects.toThrow('upstream revision');
    expect(readImportStatus(f.destination).status).toBe('verifying');
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('provenance is not verified');
  });

  it('records failures without claiming an artifact when pinned license evidence changes', async () => {
    const f = fixture();
    await forkImport(f.recipe, 'maker', f.destination, f);
    writeFileSync(join(f.destination, 'LICENSE'), 'changed\n');
    git(f.destination, 'add', 'LICENSE');
    git(f.destination, 'commit', '-qm', 'Change license evidence');
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('license evidence');
    expect(readImportStatus(f.destination)).toMatchObject({ status: 'failed' });
    expect(existsSync(join(f.destination, 'dist'))).toBe(false);
  });

  it('refuses a dirty source and preserves the failed status without running the recipe', async () => {
    const f = fixture();
    await forkImport(f.recipe, 'maker', f.destination, f);
    writeFileSync(join(f.destination, 'original.txt'), 'uncommitted\n');
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('uncommitted');
    expect(readImportStatus(f.destination)).toMatchObject({ status: 'failed' });
    expect(existsSync(join(f.destination, 'dist'))).toBe(false);
  });

  it('refuses ignored local inputs before running the recipe', async () => {
    const f = fixture();
    await forkImport(f.recipe, 'maker', f.destination, f);
    writeFileSync(join(f.destination, '.git', 'info', 'exclude'), '.env.local\n');
    writeFileSync(join(f.destination, '.env.local'), 'LOCAL_SETTING=unexpected\n');
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('ignored files');
    expect(existsSync(join(f.destination, 'dist'))).toBe(false);
  });

  it('refuses an ignored empty directory before running the recipe', async () => {
    const f = fixture();
    await forkImport(f.recipe, 'maker', f.destination, f);
    writeFileSync(join(f.destination, '.git', 'info', 'exclude'), 'node_modules/\n');
    mkdirSync(join(f.destination, 'node_modules'));
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('ignored files');
    expect(existsSync(join(f.destination, 'dist'))).toBe(false);
  });

  it('refuses source trees with unverified submodules', async () => {
    const f = fixture();
    writeFileSync(
      join(f.upstream, '.gitmodules'),
      '[submodule "vendor"]\n path = vendor\n url = ./vendor\n ignore = all\n',
    );
    git(f.upstream, 'add', '.gitmodules');
    git(f.upstream, 'update-index', '--add', '--cacheinfo', `160000,${f.revision},vendor`);
    git(f.upstream, 'commit', '-qm', 'Add submodule');
    const revision = git(f.upstream, 'rev-parse', 'HEAD');
    git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
    const recipe = { ...f.recipe, upstream: { ...f.recipe.upstream, revision } };
    await forkImport(recipe, 'maker', f.destination, f);
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('submodules are not supported');
  });

  it('refuses checkout filters before host-side checkout', async () => {
    const f = fixture();
    const marker = join(f.root, 'filter-ran');
    writeFileSync(join(f.upstream, '.gitattributes'), '*.txt filter=fixture\n');
    git(f.upstream, 'add', '.gitattributes');
    git(f.upstream, 'commit', '-qm', 'Add checkout filter');
    const revision = git(f.upstream, 'rev-parse', 'HEAD');
    git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
    writeFileSync(join(f.root, '.gitconfig'), `[filter "fixture"]\n smudge = touch ${marker}; cat\n required = true\n`);
    const recipe = { ...f.recipe, upstream: { ...f.recipe.upstream, revision } };
    await expect(forkImport(recipe, 'maker', f.destination, f)).rejects.toThrow('checkout filters are not supported');
    expect(existsSync(marker)).toBe(false);
  });

  it.each(['unset', 'unspecified'])('refuses a checkout filter literally named %s', async (name) => {
    const f = fixture();
    writeFileSync(join(f.upstream, '.gitattributes'), `*.txt filter=${name}\n`);
    git(f.upstream, 'add', '.gitattributes');
    git(f.upstream, 'commit', '-qm', 'Add checkout filter');
    const revision = git(f.upstream, 'rev-parse', 'HEAD');
    git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
    const recipe = { ...f.recipe, upstream: { ...f.recipe.upstream, revision } };
    await expect(forkImport(recipe, 'maker', f.destination, f)).rejects.toThrow('checkout filters are not supported');
  });

  it('checks committed filters even when local attributes suppress them', async () => {
    const f = fixture();
    writeFileSync(join(f.upstream, '.gitattributes'), '*.txt filter=fixture\n');
    git(f.upstream, 'add', '.gitattributes');
    git(f.upstream, 'commit', '-qm', 'Add checkout filter');
    const revision = git(f.upstream, 'rev-parse', 'HEAD');
    git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
    const recipe = { ...f.recipe, upstream: { ...f.recipe.upstream, revision } };
    const cloneFork = async (repository: string, checkout: string) => {
      await f.cloneFork(repository, checkout);
      writeFileSync(join(checkout, '.git', 'info', 'attributes'), '*.txt !filter\n');
    };
    await forkImport(recipe, 'maker', f.destination, { ...f, cloneFork });
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('checkout filters are not supported');
    expect(existsSync(join(f.destination, 'dist'))).toBe(false);
  });

  it('rejects unsafe paths before a fork can be requested', () => {
    const f = fixture();
    expect(() => parseRecipe({ ...f.recipe, build: { ...f.recipe.build, artifact: '../outside' } })).toThrow();
    expect(() => parseRecipe({ ...f.recipe, licenses: [{ ...f.recipe.licenses[0], path: '../LICENSE' }] })).toThrow();
  });
});

it('refuses a second build while the import is locked', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  mkdirSync(join(f.destination, '.git', 'ogm-import.lock'));
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('import is locked');
  expect(readImportStatus(f.destination).status).toBe('forked');
});

it('serializes a verification resume with other resumes and builds', async () => {
  const f = fixture();
  await expect(
    forkImport(f.recipe, 'maker', f.destination, {
      ...f,
      fetchFork: async () => {
        throw new Error();
      },
    }),
  ).rejects.toThrow('fork fetch verification failed');
  let release = () => {};
  let entered = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const first = forkImport(f.recipe, 'maker', f.destination, {
    ...f,
    createFork: async () => {
      entered();
      await waiting;
      return { fullName: 'maker/original', parent: 'example/original', fork: true };
    },
  });
  try {
    await started;
    await expect(forkImport(f.recipe, 'maker', f.destination, f)).rejects.toThrow('import is locked');
    await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('import is locked');
  } finally {
    release();
    await first;
  }
  expect(readImportStatus(f.destination).status).toBe('forked');
});

it('records a failed recipe step without treating its output as a built artifact', async () => {
  const f = fixture();
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, install: [{ command: process.execPath, args: ['-e', 'process.exit(7)'] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('recipe step failed');
  expect(readImportStatus(f.destination)).toMatchObject({
    status: 'failed',
    failure: expect.stringContaining('recipe step failed'),
  });
  expect(readImportStatus(f.destination).artifact).toBeUndefined();
});

it('rejects a changed checkout origin before running any build command', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  git(f.destination, 'remote', 'set-url', 'origin', 'https://github.com/other/repository.git');
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('origin no longer matches');
  expect(existsSync(join(f.destination, 'dist'))).toBe(false);
});

it('reports import status through the CLI', async () => {
  const { gm } = await import('../helpers.js');
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  const result = await gm(['games', 'import-status', '--checkout', f.destination, '--json']);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out.join('\n'))).toMatchObject({ status: 'forked', upstream: { revision: f.revision } });
  expect((await gm(['games', 'import', '--owner', 'maker'])).code).toBe(2);
});

it('creates a GitHub fork once and reuses it on a later import', async () => {
  const f = fixture();
  const bin = join(f.root, 'bin');
  const calls = join(f.root, 'gh-calls');
  const created = join(f.root, 'gh-created');
  const repositoryReady = join(f.root, 'gh-repository-ready');
  const commitReady = join(f.root, 'gh-commit-ready');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$IMPORT_TEST_CALLS"
case "$*" in
  'api --hostname github.com repos/maker/original')
    if [ -f "$IMPORT_TEST_CREATED" ]; then
      if [ ! -f "$IMPORT_TEST_REPOSITORY_READY" ]; then
        touch "$IMPORT_TEST_REPOSITORY_READY"; echo 'HTTP 404' >&2; exit 1
      fi
      echo '{"full_name":"maker/original","parent":{"full_name":"example/original"},"fork":true}'
    else echo 'HTTP 404' >&2; exit 1; fi ;;
  'api --hostname github.com user --jq .login') echo maker ;;
  'api --hostname github.com -X POST repos/example/original/forks') touch "$IMPORT_TEST_CREATED" ;;
  'api --hostname github.com repos/maker/original/commits/'*)
    if [ ! -f "$IMPORT_TEST_COMMIT_READY" ]; then
      touch "$IMPORT_TEST_COMMIT_READY"; echo 'HTTP 404' >&2; exit 1
    fi
    echo '{}' ;;
  *) exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const env = {
    PATH: `${bin}:${f.bin}:/usr/bin:/bin`,
    GH_HOST: 'different.example',
    IMPORT_TEST_CALLS: calls,
    IMPORT_TEST_CREATED: created,
    IMPORT_TEST_REPOSITORY_READY: repositoryReady,
    IMPORT_TEST_COMMIT_READY: commitReady,
  };
  await forkImport(f.recipe, 'maker', f.destination, {
    env,
    cloneFork: f.cloneFork,
    fetchFork: f.fetchFork,
    fetchUpstream: f.fetchUpstream,
  });
  await forkImport(f.recipe, 'maker', join(f.root, 'second-checkout'), {
    env,
    cloneFork: f.cloneFork,
    fetchFork: f.fetchFork,
    fetchUpstream: f.fetchUpstream,
  });
  const requests = readFileSync(calls, 'utf8');
  expect(requests.match(/api --hostname github.com -X POST repos\/example\/original\/forks/g)).toHaveLength(1);
  expect(requests).toContain(`api --hostname github.com repos/maker/original/commits/${f.revision}`);
  expect(
    requests
      .split('\n')
      .filter(Boolean)
      .every((request) => request.startsWith('api --hostname github.com ')),
  ).toBe(true);
});

it('passes GitHub credentials to git fetch without exposing them to the build', async () => {
  const f = fixture();
  writeFileSync(
    join(f.bin, 'gh'),
    `#!/bin/sh\nif [ "$1 $2 $3" = 'auth git-credential get' ]; then\n  printf 'username=x-access-token\\npassword=%s\\n' "$GH_TOKEN"\nelse exit 1; fi\n`,
  );
  chmodSync(join(f.bin, 'gh'), 0o755);
  writeFileSync(
    join(f.bin, 'git'),
    `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === '-C' && args[1] === ${JSON.stringify(f.root)} && args.includes('--show-toplevel')) process.exit(128);
if (args.includes('fetch')) {
  if (process.env.GH_TOKEN !== 'fixture-github-token' || process.env.GH_CONFIG_DIR !== ${JSON.stringify(f.root)} ||
      process.env.XDG_CONFIG_HOME !== ${JSON.stringify(f.root)}) process.exit(93);
  const config = [];
  for (let i=0; i<args.length; i++) if (args[i] === '-c' && args[i+1]?.startsWith('credential.')) config.push('-c',args[++i]);
  const auth = spawnSync('/usr/bin/git', [...config,'credential','fill'], {
    input: 'protocol=https\\nhost=github.com\\n\\n', encoding: 'utf8', env: process.env
  });
  if (auth.status !== 0 || !auth.stdout.includes('password=fixture-github-token')) process.exit(92);
  const remote = args.indexOf('origin') >= 0 ? args.indexOf('origin') : args.indexOf('upstream');
  args[remote] = ${JSON.stringify(f.bare)};
}
const result = spawnSync('/usr/bin/git', args, {stdio: 'inherit'});
process.exit(result.status ?? 1);
`,
  );
  chmodSync(join(f.bin, 'git'), 0o755);
  const env = { ...f.env, GH_TOKEN: 'fixture-github-token', GH_CONFIG_DIR: f.root, XDG_CONFIG_HOME: f.root };
  await forkImport(f.recipe, 'maker', f.destination, { env, createFork: f.createFork, cloneFork: f.cloneFork });
  expect((await buildImport(f.destination, env, f.options)).status).toBe('built');
  expect(readFileSync(join(f.destination, 'dist', 'result.txt'), 'utf8')).toBe('built');
});

it('checks Git URL rewrites from the same XDG configuration used for transport', async () => {
  const f = fixture();
  const xdg = join(f.root, 'xdg');
  mkdirSync(join(xdg, 'git'), { recursive: true });
  writeFileSync(join(xdg, 'git', 'config'), '[url "https://other.example/"]\n insteadOf = https://github.com/\n');
  await expect(
    forkImport(f.recipe, 'maker', f.destination, { ...f, env: { ...f.env, XDG_CONFIG_HOME: xdg } }),
  ).rejects.toThrow('fork origin verification failed');
});

it('rejects artifact symlinks instead of hashing files outside the checkout', () => {
  const root = tempDir('ogm-import-artifact-');
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'outside'), 'outside');
  symlinkSync(join(root, 'outside'), join(root, 'dist', 'outside'));
  expect(() => artifactDigest(root, 'dist')).toThrow('symlink');
});

it('rejects artifact files and directories without content', () => {
  const root = tempDir('ogm-import-empty-artifact-');
  writeFileSync(join(root, 'empty'), '');
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'dist', 'empty'), '');
  expect(() => artifactDigest(root, 'empty')).toThrow('no content');
  expect(() => artifactDigest(root, 'dist')).toThrow('no content');
  writeFileSync(join(root, 'dist', 'output'), 'built');
  expect(artifactDigest(root, 'dist')).toMatch(/^[a-f0-9]{64}$/);
});

it('marks an executable artifact stale when its execute permission changes', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  await buildImport(f.destination, f.env, f.options);
  const artifact = join(f.destination, 'dist', 'result.txt');
  chmodSync(artifact, 0o755);
  expect(inspectImportStatus(f.destination, f.env).freshness).toBe('stale');
});

it('marks an artifact stale when its directory becomes writable by other users', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  await buildImport(f.destination, f.env, f.options);
  chmodSync(join(f.destination, 'dist'), 0o777);
  expect(inspectImportStatus(f.destination, f.env).freshness).toBe('stale');
});

it('cleans the private build after producing a read-only output directory', async () => {
  const f = fixture();
  const code =
    "const fs=require('fs'); fs.mkdirSync('dist'); fs.writeFileSync('dist/result.txt','built'); fs.chmodSync('dist',0o555)";
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, build: [{ command: process.execPath, args: ['-e', code] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  try {
    expect((await buildImport(f.destination, f.env, f.options)).status).toBe('built');
    expect(inspectImportStatus(f.destination, f.env).freshness).toBe('current');
  } finally {
    if (existsSync(join(f.destination, 'dist'))) chmodSync(join(f.destination, 'dist'), 0o755);
  }
});

it('does not follow symlinks while removing a private build tree', () => {
  const root = tempDir('ogm-import-cleanup-');
  const scratch = join(root, 'scratch');
  const outside = join(root, 'outside');
  mkdirSync(scratch);
  mkdirSync(outside);
  writeFileSync(join(outside, 'keep'), 'safe');
  symlinkSync(outside, join(scratch, 'link'));
  chmodSync(scratch, 0o555);
  removePrivateTree(scratch);
  expect(existsSync(scratch)).toBe(false);
  expect(readFileSync(join(outside, 'keep'), 'utf8')).toBe('safe');
});

it.each([
  { mode: 0o755, mask: 0o077 },
  { mode: 0o700, mask: 0o022 },
])('preserves artifact permissions with mode $mode and umask $mask', ({ mode, mask }) => {
  const root = tempDir('ogm-import-copy-');
  const source = join(root, 'source');
  const destination = join(root, 'destination');
  mkdirSync(join(source, 'dist', 'nested'), { recursive: true });
  mkdirSync(destination);
  writeFileSync(join(source, 'dist', 'nested', 'game'), 'built');
  for (const path of [join(source, 'dist'), join(source, 'dist', 'nested'), join(source, 'dist', 'nested', 'game')])
    chmodSync(path, mode);
  const previous = process.umask(mask);
  try {
    copyArtifact(source, destination, 'dist');
  } finally {
    process.umask(previous);
  }
  expect(artifactDigest(destination, 'dist')).toBe(artifactDigest(source, 'dist'));
});

it('keeps older artifact identities readable but requires a rebuild', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  const built = await buildImport(f.destination, f.env, f.options);
  const legacy = {
    ...built,
    artifact: { ...built.artifact!, algorithm: 'sha256-tree-v1', sha256: digest('10:result.txt:5:built') },
  };
  writeFileSync(join(f.destination, '.git', 'ogm-import.json'), JSON.stringify(legacy));
  expect(readImportStatus(f.destination).artifact?.algorithm).toBe('sha256-tree-v1');
  expect(inspectImportStatus(f.destination, f.env).freshness).toBe('stale');
});

it('marks an artifact stale when an empty output directory is removed', async () => {
  const f = fixture();
  const code =
    "const fs=require('fs'); fs.mkdirSync('dist'); fs.mkdirSync('dist/empty'); fs.writeFileSync('dist/result.txt','built')";
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, build: [{ command: process.execPath, args: ['-e', code] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  await buildImport(f.destination, f.env, f.options);
  rmdirSync(join(f.destination, 'dist', 'empty'));
  expect(inspectImportStatus(f.destination, f.env).freshness).toBe('stale');
});

it('refuses a revision that exists on the fork but not upstream', async () => {
  const f = fixture();
  const forkEdit = join(f.root, 'fork-edit');
  execFileSync('git', ['clone', '--quiet', f.bare, forkEdit]);
  writeFileSync(join(forkEdit, 'fork-only.txt'), 'fork-only\n');
  git(forkEdit, 'add', 'fork-only.txt');
  git(forkEdit, 'commit', '-qm', 'Fork-only change');
  const forkOnly = git(forkEdit, 'rev-parse', 'HEAD');
  git(forkEdit, 'push', '--quiet', 'origin', 'HEAD:main');
  const recipe = { ...f.recipe, upstream: { ...f.recipe.upstream, revision: forkOnly } };
  await expect(forkImport(recipe, 'maker', f.destination, f)).rejects.toThrow('upstream revision');
  expect(readImportStatus(f.destination).status).toBe('verifying');
});

it('keeps the previous successful source and artifact identity after a failed retry', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  const first = await buildImport(f.destination, f.env, f.options);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('artifact path already exists');
  expect(readImportStatus(f.destination)).toMatchObject({
    status: 'failed',
    lastSuccessfulBuild: { sourceRevision: first.sourceRevision, artifact: first.artifact },
  });
});

it('accepts the declared output even when upstream does not ignore it', async () => {
  const f = fixture();
  git(f.upstream, 'rm', '-q', '.gitignore');
  git(f.upstream, 'commit', '-qm', 'Do not ignore output');
  const revision = git(f.upstream, 'rev-parse', 'HEAD');
  git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
  const recipe = { ...f.recipe, upstream: { ...f.recipe.upstream, revision } };
  await forkImport(recipe, 'maker', f.destination, f);
  expect((await buildImport(f.destination, f.env, f.options)).status).toBe('built');
});

it('rejects an adapter revision absent from its committed evidence', async () => {
  const f = fixture();
  const recipe = { ...f.recipe, adapter: { ...f.recipe.adapter, revision: 'b'.repeat(40) } };
  await forkImport(recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('adapter evidence does not match');
  expect(existsSync(join(f.destination, 'dist'))).toBe(false);
});

it('rejects an adapter identity that differs from its tracked evidence', async () => {
  const f = fixture();
  const recipe = { ...f.recipe, adapter: { ...f.recipe.adapter, name: 'other-adapter', version: '2.0.0' } };
  await forkImport(recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('adapter evidence does not match');
});

it('verifies adapter evidence against the captured source revision', async () => {
  const f = fixture();
  const adapterRevision = 'b'.repeat(40);
  const differentAdapter = JSON.stringify({ name: 'fixture-adapter', version: '1.0.0', revision: adapterRevision });
  writeFileSync(join(f.upstream, 'adapter.lock'), differentAdapter);
  git(f.upstream, 'commit', '-qam', 'Change adapter');
  const otherRevision = git(f.upstream, 'rev-parse', 'HEAD');
  git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
  const recipe = {
    ...f.recipe,
    adapter: {
      ...f.recipe.adapter,
      revision: adapterRevision,
      evidence: { path: 'adapter.lock', sha256: digest(differentAdapter) },
    },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  writeFileSync(
    join(f.bin, 'git'),
    `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('ls-tree') && args.includes(':(literal)adapter.lock'))
  spawnSync('/usr/bin/git', ['-C', ${JSON.stringify(f.destination)}, 'checkout', '--quiet', '--detach', ${JSON.stringify(otherRevision)}]);
const result = spawnSync('/usr/bin/git', args, {stdio: 'inherit'});
if (args.includes('show') && args.some((arg)=>arg.endsWith(':adapter.lock')))
  spawnSync('/usr/bin/git', ['-C', ${JSON.stringify(f.destination)}, 'checkout', '--quiet', '--detach', ${JSON.stringify(f.revision)}]);
process.exit(result.status ?? 1);
`,
  );
  chmodSync(join(f.bin, 'git'), 0o755);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('adapter evidence does not match');
  expect(git(f.destination, 'rev-parse', 'HEAD')).toBe(f.revision);
});

it('marks the saved build stale when its artifact or source changes', async () => {
  const f = fixture();
  const env = f.env;
  await forkImport(f.recipe, 'maker', f.destination, f);
  await buildImport(f.destination, env, f.options);
  expect(inspectImportStatus(f.destination, env).freshness).toBe('current');
  writeFileSync(join(f.destination, 'dist/result.txt'), 'different');
  expect(inspectImportStatus(f.destination, env).freshness).toBe('stale');
  writeFileSync(join(f.destination, 'dist/result.txt'), 'built');
  writeFileSync(join(f.destination, 'original.txt'), 'new committed source');
  git(f.destination, 'add', 'original.txt');
  git(f.destination, 'commit', '-qm', 'Change source');
  expect(inspectImportStatus(f.destination, env).freshness).toBe('stale');
});

it('builds the pinned source even if the checkout changes briefly during a recipe', async () => {
  const f = fixture();
  const ready = join(f.root, 'step-ready');
  const go = join(f.root, 'step-go');
  const read = join(f.root, 'step-read');
  const finish = join(f.root, 'step-finish');
  const script = `const fs=require('fs');
const wait=(path, done)=>fs.existsSync(path) ? done() : setTimeout(()=>wait(path,done),20);
fs.mkdirSync('dist'); fs.writeFileSync(${JSON.stringify(ready)},'ready');
wait(${JSON.stringify(go)},()=>{ fs.writeFileSync('dist/result.txt',fs.readFileSync('original.txt'));
  fs.writeFileSync(${JSON.stringify(read)},'read'); wait(${JSON.stringify(finish)},()=>{}); });`;
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, build: [{ command: process.execPath, args: ['-e', script] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  const building = buildImport(f.destination, f.env, f.options);
  try {
    await vi.waitFor(() => expect(existsSync(ready)).toBe(true));
    writeFileSync(join(f.destination, 'original.txt'), 'temporary edit\n');
    writeFileSync(go, 'go');
    await vi.waitFor(() => expect(existsSync(read)).toBe(true));
  } finally {
    writeFileSync(join(f.destination, 'original.txt'), 'updated original layout\n');
    writeFileSync(finish, 'finish');
  }
  await building;
  expect(readFileSync(join(f.destination, 'dist', 'result.txt'), 'utf8')).toBe('updated original layout\n');
});

it('keeps installation inputs private and marks new ignored checkout files stale', async () => {
  const f = fixture();
  const recipe = {
    ...f.recipe,
    build: {
      ...f.recipe.build,
      install: [
        {
          command: process.execPath,
          args: [
            '-e',
            "require('fs').mkdirSync('node_modules'); require('fs').writeFileSync('node_modules/input','v1')",
          ],
        },
      ],
    },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  writeFileSync(join(f.destination, '.git', 'info', 'exclude'), 'node_modules/\n');
  await buildImport(f.destination, f.env, f.options);
  expect(inspectImportStatus(f.destination, f.env).freshness).toBe('current');
  expect(existsSync(join(f.destination, 'node_modules'))).toBe(false);
  mkdirSync(join(f.destination, 'node_modules'));
  writeFileSync(join(f.destination, 'node_modules', 'input'), 'v2');
  expect(inspectImportStatus(f.destination, f.env).freshness).toBe('stale');
});

it('retains GitHub provenance when a fork switches to SSH', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  git(f.destination, 'remote', 'set-url', 'origin', 'git@github.com:maker/original.git');
  expect((await buildImport(f.destination, f.env, f.options)).status).toBe('built');
});

it('times out a step even if it catches SIGTERM, and stops its descendants before unlocking', async () => {
  const f = fixture();
  const marker = join(f.destination, 'late-write');
  const childCode = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(marker)}, 'late'), 1000)`;
  const parentCode = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], {stdio:'ignore'}); process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000)`;
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, install: [{ command: process.execPath, args: ['-e', parentCode] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, { ...f.options, stepTimeoutMs: 400 })).rejects.toThrow(
    'install step 1 (timed out)',
  );
  await new Promise((done) => setTimeout(done, 1200));
  expect(existsSync(marker)).toBe(false);
  expect(existsSync(join(f.destination, '.git', 'ogm-import.lock'))).toBe(false);
  expect(readImportStatus(f.destination).status).toBe('failed');
});

it('resumes a clean partial checkout after a transient upstream fetch failure', async () => {
  const f = fixture();
  const fetchUpstream = vi
    .fn()
    .mockRejectedValueOnce(new Error('temporary network failure'))
    .mockImplementation(f.fetchUpstream);
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow('upstream fetch');
  expect(readImportStatus(f.destination)).toMatchObject({
    status: 'verifying',
    failure: 'upstream fetch verification failed',
  });
  const result = await forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream });
  expect(result.status).toBe('forked');
  expect(f.cloneFork).toHaveBeenCalledTimes(1);
  expect(git(f.destination, 'rev-parse', 'HEAD')).toBe(f.revision);
});

it('refuses to resume a partial checkout containing the operator’s files', async () => {
  const f = fixture();
  const fetchUpstream = vi
    .fn()
    .mockRejectedValueOnce(new Error('temporary network failure'))
    .mockImplementation(f.fetchUpstream);
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow();
  writeFileSync(join(f.destination, 'keep-me.txt'), 'keep');
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow();
  expect(readFileSync(join(f.destination, 'keep-me.txt'), 'utf8')).toBe('keep');
});

it('runs the CLI fork, production clone and upstream fetch against local Git remotes', async () => {
  const { gm } = await import('../helpers.js');
  const f = fixture();
  const bin = join(f.root, 'cli-bin');
  const recipeFile = join(f.root, 'recipe.json');
  mkdirSync(bin);
  writeFileSync(recipeFile, JSON.stringify(f.recipe));
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
case "$*" in
  'api --hostname github.com repos/maker/original') echo '{"full_name":"maker/original","parent":{"full_name":"example/original"},"fork":true}' ;;
  'api --hostname github.com repos/maker/original/commits/'*) echo '{}' ;;
  *) exit 1 ;;
esac
`,
  );
  const gitWrapper = `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === '-C' && args[1] === ${JSON.stringify(f.root)} && args.includes('--show-toplevel')) process.exit(128);
const source = 'https://github.com/maker/original.git';
const clone = args.indexOf('clone');
if (clone >= 0) args[args.indexOf(source)] = ${JSON.stringify(f.bare)};
const fetch = args.indexOf('fetch');
if (fetch >= 0) { const remote = args.indexOf('upstream', fetch); if (remote >= 0) args[remote] = ${JSON.stringify(f.upstream)}; else args[args.indexOf('origin', fetch)] = ${JSON.stringify(f.bare)}; }
const result = spawnSync('/usr/bin/git', args, {stdio: 'inherit'});
if (result.status === 0 && clone >= 0) {
  const fixed = spawnSync('/usr/bin/git', ['-C', args[args.length - 1], 'remote', 'set-url', 'origin', source]);
  if (fixed.status !== 0) process.exit(1);
}
process.exit(result.status ?? 1);
`;
  writeFileSync(join(bin, 'git'), gitWrapper);
  copyFileSync(join(f.bin, 'sandbox'), join(bin, 'sandbox'));
  chmodSync(join(bin, 'sandbox'), 0o755);
  chmodSync(join(bin, 'gh'), 0o755);
  chmodSync(join(bin, 'git'), 0o755);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: f.root };
  const imported = await gm(
    ['games', 'import', '--recipe', recipeFile, '--owner', 'maker', '--checkout', f.destination, '--json'],
    { cwd: f.root, env },
  );
  expect(imported.code, imported.err.join('\n')).toBe(0);
  expect(JSON.parse(imported.out.join('\n'))).toMatchObject({ status: 'forked', upstream: { revision: f.revision } });
  const built = await gm(
    ['games', 'import-build', '--checkout', f.destination, '--sandbox', f.options.sandboxBinary, '--json'],
    { cwd: f.root, env },
  );
  expect(built.code, built.err.join('\n')).toBe(0);
  expect(JSON.parse(built.out.join('\n')).artifact.sha256).toBe(digest('d:1:.:493:f:10:result.txt:5:420:built'));
});

it('refuses tracked source changes and unrelated untracked files produced by the build', async () => {
  const f = fixture();
  const code =
    "const fs=require('fs'); fs.mkdirSync('dist'); fs.writeFileSync('dist/result.txt','ok'); fs.writeFileSync('original.txt','changed'); fs.writeFileSync('extra.txt','untracked')";
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, build: [{ command: process.execPath, args: ['-e', code] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('uncommitted files');
  expect(readImportStatus(f.destination).status).toBe('failed');
});

it('fails closed when a sandbox binary is not supplied', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, { HOME: f.root, PATH: '/usr/bin:/bin' })).rejects.toThrow(
    'sandbox binary is required',
  );
  expect(existsSync(join(f.destination, 'dist'))).toBe(false);
  expect(readImportStatus(f.destination).status).toBe('failed');
});

it('rejects an apparently successful build that leaves a child writing the artifact', async () => {
  const f = fixture();
  const childCode = "setTimeout(() => require('fs').writeFileSync('dist/late.txt','late'), 1200)";
  const parentCode = `const fs=require('fs'); fs.mkdirSync('dist'); fs.writeFileSync('dist/first.txt','partial'); require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], {stdio:'ignore'}).unref();`;
  const recipe = {
    ...f.recipe,
    build: { ...f.recipe.build, build: [{ command: process.execPath, args: ['-e', parentCode] }] },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, f.options)).rejects.toThrow('left processes running');
  await new Promise((done) => setTimeout(done, 1400));
  expect(existsSync(join(f.destination, 'dist/late.txt'))).toBe(false);
  expect(readImportStatus(f.destination).status).toBe('failed');
});

it('stages selected toolchains and offline caches without modifying their originals', async () => {
  const f = fixture();
  const toolchain = join(f.root, 'trusted-toolchain');
  const corepack = join(f.root, 'trusted-corepack');
  const store = join(f.root, 'trusted-store');
  const npmCache = join(f.root, 'trusted-npm-cache');
  mkdirSync(join(toolchain, 'bin'), { recursive: true });
  mkdirSync(corepack);
  mkdirSync(store);
  mkdirSync(npmCache);
  writeFileSync(join(corepack, 'marker'), 'corepack');
  writeFileSync(join(store, 'marker'), 'store');
  writeFileSync(join(npmCache, 'marker'), 'npm');
  writeFileSync(
    join(toolchain, 'bin', 'fixture-builder'),
    `#!${process.execPath}\nconst fs=require('node:fs'); fs.mkdirSync('dist'); fs.writeFileSync('dist/result.txt', fs.readFileSync(process.env.COREPACK_HOME + '/marker') + ':' + fs.readFileSync(process.env.npm_config_store_dir + '/marker') + ':' + fs.readFileSync(process.env.npm_config_cache + '/marker'));\n`,
  );
  chmodSync(join(toolchain, 'bin', 'fixture-builder'), 0o755);
  const recipe = { ...f.recipe, build: { ...f.recipe.build, build: [{ command: 'fixture-builder', args: [] }] } };
  await forkImport(recipe, 'maker', f.destination, f);
  const result = await buildImport(f.destination, f.env, {
    ...f.options,
    toolchains: [toolchain],
    corepackCache: corepack,
    pnpmStore: store,
    npmCache,
  });
  expect(result.status).toBe('built');
  expect(readFileSync(join(f.destination, 'dist/result.txt'), 'utf8')).toBe('corepack:store:npm');
  expect(readFileSync(join(corepack, 'marker'), 'utf8')).toBe('corepack');
  expect(readFileSync(join(store, 'marker'), 'utf8')).toBe('store');
  expect(readFileSync(join(npmCache, 'marker'), 'utf8')).toBe('npm');
});

it('refuses an installer script as the native sandbox binary', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  await expect(buildImport(f.destination, f.env, { sandboxBinary: join(f.bin, 'sandbox') })).rejects.toThrow(
    'native Linux binary',
  );
  expect(existsSync(join(f.destination, 'dist'))).toBe(false);
});

it('refuses to stage a protected asset directory as a toolchain', async () => {
  const f = fixture();
  const assets = join(f.root, 'asset-library');
  mkdirSync(assets);
  await forkImport(f.recipe, 'maker', f.destination, f);
  await expect(
    buildImport(f.destination, f.env, { ...f.options, toolchains: [assets], protectedRoots: [assets] }),
  ).rejects.toThrow('protected host files');
});

it('denies protected paths outside /tmp even when TMPDIR points at them', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  const protectedRoot = realpathSync('/usr/share/git-core/templates');
  vi.stubEnv('TMPDIR', '/usr/share/git-core');
  let sandbox: ReturnType<typeof createImportSandbox> | undefined;
  try {
    sandbox = createImportSandbox(f.destination, f.env, { ...f.options, protectedRoots: [protectedRoot] });
    const config = readFileSync(join(sandbox.env.CODEX_HOME!, 'config.toml'), 'utf8');
    expect(config).toContain(`${JSON.stringify(protectedRoot)} = "deny"`);
  } finally {
    sandbox?.cleanup();
    vi.unstubAllEnvs();
  }
});

it('imports an explicitly named existing fork', async () => {
  const f = fixture();
  const createFork = vi.fn(async () => ({ fullName: 'maker/custom-fork', parent: 'example/original', fork: true }));
  const cloneFork = vi.fn(async (repository: string, checkout: string) => {
    await f.cloneFork(repository, checkout);
    git(checkout, 'remote', 'set-url', 'origin', 'https://github.com/maker/custom-fork.git');
  });
  const imported = await forkImport(f.recipe, 'maker', f.destination, {
    ...f,
    name: 'custom-fork',
    createFork,
    cloneFork,
  });
  expect(imported.fork.repository).toBe('maker/custom-fork');
});

it('rejects an upstream URL rewritten by Git configuration before fetching it', async () => {
  const f = fixture();
  const cloneFork = vi.fn(async (repository: string, checkout: string) => {
    await f.cloneFork(repository, checkout);
    git(checkout, 'config', 'url.https://different.invalid/.insteadOf', 'https://github.com/example/original.git');
  });
  await expect(
    forkImport(f.recipe, 'maker', f.destination, {
      createFork: f.createFork,
      cloneFork,
      fetchFork: f.fetchFork,
      env: f.env,
    }),
  ).rejects.toThrow('upstream fetch');
  expect(readImportStatus(f.destination)).toMatchObject({
    status: 'verifying',
    failure: 'upstream fetch verification failed',
  });
});

it('supports Unicode and spaces in tracked evidence and artifact paths', async () => {
  const f = fixture();
  const licensePath = 'Licence Étrangère.txt';
  writeFileSync(join(f.upstream, licensePath), 'other license\n');
  git(f.upstream, 'add', licensePath);
  git(f.upstream, 'commit', '-qm', 'Add license');
  const revision = git(f.upstream, 'rev-parse', 'HEAD');
  git(f.upstream, 'push', '--quiet', f.bare, 'HEAD:main');
  const code = "const f=require('fs'); f.mkdirSync('build output'); f.writeFileSync('build output/result.txt','built')";
  const recipe = {
    ...f.recipe,
    upstream: { ...f.recipe.upstream, revision },
    licenses: [{ path: licensePath, sha256: digest('other license\n'), description: 'fixture license' }],
    build: { ...f.recipe.build, build: [{ command: process.execPath, args: ['-e', code] }], artifact: 'build output' },
  };
  await forkImport(recipe, 'maker', f.destination, f);
  expect((await buildImport(f.destination, f.env, f.options)).artifact?.path).toBe('build output');
});

it('denies the account home even when the configured HOME is different', async () => {
  const f = fixture();
  await forkImport(f.recipe, 'maker', f.destination, f);
  const accountHome = realpathSync(userInfo().homedir);
  const sandbox = createImportSandbox(f.destination, f.env, f.options);
  try {
    const config = readFileSync(join(sandbox.env.CODEX_HOME!, 'config.toml'), 'utf8');
    if (accountHome === '/tmp' || accountHome.startsWith('/tmp/')) expect(config).toContain('":slash_tmp" = "deny"');
    else expect(config).toContain(`${JSON.stringify(accountHome)} = "deny"`);
  } finally {
    sandbox.cleanup();
  }
});

function unrelatedCommit(repository: string): string {
  const tree = execFileSync('git', ['-C', repository, 'mktree'], { input: '', encoding: 'utf8' }).trim();
  return git(repository, 'commit-tree', tree, '-m', 'Unrelated history');
}

it('prunes an upstream branch deleted before a resumed verification', async () => {
  const f = fixture();
  git(f.upstream, 'branch', 'old', f.revision);
  const fetchUpstream = vi.fn(async (repository: string, checkout: string) => {
    await f.fetchUpstream(repository, checkout);
    if (fetchUpstream.mock.calls.length === 1) throw new Error('interrupted after fetch');
  });
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow('upstream fetch');
  const replacement = unrelatedCommit(f.upstream);
  git(f.upstream, 'update-ref', 'refs/heads/main', replacement);
  git(f.upstream, 'update-ref', '-d', 'refs/heads/old');
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow(
    'upstream revision',
  );
  expect(readImportStatus(f.destination).status).toBe('verifying');
});

it('prunes a fork branch deleted before a resumed verification', async () => {
  const f = fixture();
  git(f.bare, 'branch', 'old', f.revision);
  const fetchUpstream = vi.fn().mockRejectedValueOnce(new Error('interrupted')).mockImplementation(f.fetchUpstream);
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow('upstream fetch');
  const replacement = unrelatedCommit(f.upstream);
  git(f.bare, 'fetch', '--quiet', f.upstream, replacement);
  git(f.bare, 'update-ref', 'refs/heads/main', replacement);
  git(f.bare, 'update-ref', '-d', 'refs/heads/old');
  await expect(forkImport(f.recipe, 'maker', f.destination, { ...f, fetchUpstream })).rejects.toThrow(
    'upstream revision',
  );
  expect(readImportStatus(f.destination).status).toBe('verifying');
});

it('refuses a checkout inside another Git repository', async () => {
  const f = fixture();
  await expect(forkImport(f.recipe, 'maker', join(f.upstream, 'nested'), f)).rejects.toThrow(
    'outside an existing Git repository',
  );
  expect(f.createFork).not.toHaveBeenCalled();
});
