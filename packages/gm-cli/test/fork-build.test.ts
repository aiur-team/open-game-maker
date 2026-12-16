import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { assertForkRevision, buildForkSnapshot, forkBuildRecipe } from '../src/fork-build.js';
import { sandboxPath, trustedExecutable } from '../src/publish-sandbox.js';
import { workspaceRoot } from '../src/outbox.js';
import { tempDir } from './helpers.js';
import { preparedLibrary, useOrc } from './assets-fixture.js';

it('requires an explicit supported recipe and lockfile at a standalone repository root', () => {
  const root = tempDir('fork-recipe-');
  const nested = join(root, 'games/demo');
  mkdirSync(nested, { recursive: true });
  expect(forkBuildRecipe(root, root)).toBeNull();
  writeFileSync(join(root, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
  expect(() => forkBuildRecipe(root, root)).toThrow('package-lock.json');
  writeFileSync(join(root, 'package-lock.json'), '{}');
  expect(forkBuildRecipe(root, root)).toEqual({ packageManager: 'npm' });
  rmSync(join(root, 'package-lock.json'));
  writeFileSync(join(root, 'npm-shrinkwrap.json'), '{}');
  expect(forkBuildRecipe(root, root)).toEqual({ packageManager: 'npm' });
  expect(forkBuildRecipe(root, nested)).toBeNull();
  writeFileSync(join(root, '.ogm-build.json'), '{"version":1,"packageManager":"npm","command":"sh"}');
  expect(() => forkBuildRecipe(root, root)).toThrow('unsupported');
});

it('rejects tracked changes even inside an excluded runtime directory', () => {
  const root = tempDir('fork-revision-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q');
  mkdirSync(join(root, '.gm/context'), { recursive: true });
  const source = join(root, '.gm/context/tracked.json');
  writeFileSync(source, 'original');
  git('add', '.');
  git('commit', '-qm', 'tracked runtime path');
  const sha = git('rev-parse', 'HEAD');
  writeFileSync(join(root, '.gm/context/token.json'), 'runtime');
  expect(() => assertForkRevision(root, sha)).not.toThrow();
  writeFileSync(source, 'modified');
  expect(() => assertForkRevision(root, sha)).toThrow('commit the standalone game source');
});

it('rejects ignored local build inputs that are absent from the recorded revision', () => {
  const root = tempDir('fork-ignored-input-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q');
  writeFileSync(join(root, '.gitignore'), 'settings.local\n');
  git('add', '.');
  git('commit', '-qm', 'ignore local settings');
  const sha = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'settings.local'), 'changes the build');
  expect(() => assertForkRevision(root, sha)).toThrow('commit the standalone game source');
});

it('uses host Git even when the fork places a fake Git executable in PATH', () => {
  const root = tempDir('fork-host-git-');
  execFileSync('git', ['-C', root, 'init', '-q']);
  writeFileSync(join(root, 'source.txt'), 'source');
  execFileSync('git', ['-C', root, 'add', 'source.txt']);
  execFileSync('git', [
    '-C',
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '-qm',
    'source',
  ]);
  const sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const bin = join(root, 'node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexit 42\n', { mode: 0o755 });
  const path = `${bin}:/usr/bin:/bin`;
  vi.stubEnv('PATH', path);
  try {
    expect(() => assertForkRevision(root, sha, false, { PATH: path })).not.toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('excludes enclosing repositories when a fork contains a nested Git root', () => {
  const root = tempDir('fork-nested-git-');
  const nested = join(root, 'src');
  const bin = join(root, 'node_modules/.bin');
  mkdirSync(nested, { recursive: true });
  mkdirSync(bin, { recursive: true });
  execFileSync('git', ['-C', root, 'init', '-q']);
  execFileSync('git', ['-C', nested, 'init', '-q']);
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexit 42\n', { mode: 0o755 });
  const path = `${bin}:/usr/bin:/bin`;
  expect(workspaceRoot(nested, { PATH: path })).toBe(nested);
  expect(sandboxPath([nested], path).split(':')).not.toContain(bin);
  expect(trustedExecutable('git', [nested], path)).not.toBe(join(bin, 'git'));
});

it('refuses a linked or oversized fork recipe before reading it', () => {
  const root = tempDir('fork-recipe-safety-');
  const recipe = join(root, '.ogm-build.json');
  writeFileSync(join(root, 'package-lock.json'), '{}');
  writeFileSync(join(root, 'target.json'), '{"version":1,"packageManager":"npm"}');
  symlinkSync(join(root, 'target.json'), recipe);
  expect(() => forkBuildRecipe(root, root)).toThrow('invalid .ogm-build.json');
  rmSync(recipe);
  writeFileSync(recipe, ' '.repeat(8193));
  expect(() => forkBuildRecipe(root, root)).toThrow('invalid .ogm-build.json');
});

it('times out a stuck fork build and removes its private sandbox profile', async () => {
  const root = tempDir('fork-timeout-');
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  mkdirSync(bin);
  mkdirSync(game);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nif [ "$1" = ci ]; then exit 0; fi\nexec sleep 2\n', { mode: 0o755 });
  await expect(
    buildForkSnapshot(game, { PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: root }, join(game, '.gm', 'out'), 100),
  ).rejects.toThrow('timed out');
  expect(
    existsSync(join(game, '.gm')) && readdirSync(join(game, '.gm')).some((name) => name.startsWith('fork-build-')),
  ).toBe(false);
});

it('stops interrupted fork verification before restoring assets and the previous dist', async () => {
  const root = tempDir('fork-interrupt-');
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  const history = join(root, 'history');
  const asset = join(game, 'public/a/original');
  const legacyDist = join(game, 'dist');
  mkdirSync(bin);
  mkdirSync(history, { mode: 0o700 });
  mkdirSync(join(game, 'public/a'), { recursive: true });
  mkdirSync(legacyDist);
  writeFileSync(join(legacyDist, 'previous'), 'original build');
  execFileSync('git', ['-C', game, 'init', '-q']);
  writeFileSync(join(game, '.gitignore'), 'public/a/\n');
  writeFileSync(asset, 'original asset');
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(bin, 'pnpm'),
    '#!/bin/sh\nmkdir "$OGM_BUILD_OUTPUT_DIR"\nprintf "%s\\n" "$$" > "$OGM_BUILD_OUTPUT_DIR/started"\nexec sleep 30\n',
    { mode: 0o755 },
  );
  const output = join(game, '.gm', 'out');
  const started = join(legacyDist, 'started');
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: root, OGM_FORK_ASSET_HISTORY_DIR: history };
  const cancelled = buildForkSnapshot(game, env, output, 5000, 'pnpm', ['run', 'build:verify']).catch(
    (error: unknown) => error,
  );
  await expect.poll(() => existsSync(started)).toBe(true);
  const pid = Number(readFileSync(started, 'utf8'));
  expect(existsSync(asset)).toBe(false);
  process.emit('SIGINT', 'SIGINT');
  expect(await cancelled).toMatchObject({ message: expect.stringContaining('standalone build interrupted') });
  expect(() => process.kill(pid, 0)).toThrow();
  expect(readFileSync(asset, 'utf8')).toBe('original asset');
  expect(readdirSync(legacyDist)).toEqual(['previous']);
  expect(readFileSync(join(legacyDist, 'previous'), 'utf8')).toBe('original build');
  expect(readdirSync(join(game, '.gm')).filter((name) => /^(fork-build|verify-dist)-/u.test(name))).toEqual([]);
});

it.each([
  { name: 'completes', command: 'mkdir dist; printf fresh > dist/index.html' },
  { name: 'fails', command: 'mkdir dist; printf partial > dist/index.html; exit 7', error: 'fork build failed' },
  { name: 'produces nothing', command: 'exit 0', error: 'fork build output must be a real directory' },
])('preserves root dist when pnpm verification $name', async ({ command, error }) => {
  const root = tempDir('fork-verify-dist-');
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  const legacyDist = join(game, 'dist');
  const output = join(game, '.gm', 'tmp', 'verify', 'dist');
  mkdirSync(bin);
  mkdirSync(legacyDist, { recursive: true });
  writeFileSync(join(legacyDist, 'index.html'), 'previous');
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/bin/sh',
      'set -eu',
      'test "$*" = "run build:verify"',
      'test "$OGM_BUILD_OUTPUT_DIR" = "$PWD/dist"',
      'test ! -e dist',
      'grep -Eq \'verify-dist-[^"]+" = "deny"\' "$CODEX_HOME/config.toml"',
      command,
    ].join('\n'),
    { mode: 0o755 },
  );
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: root };
  const verification = buildForkSnapshot(game, env, output, 5000, 'pnpm', ['run', 'build:verify']);
  if (error) {
    await expect(verification).rejects.toThrow(error);
    expect(existsSync(output)).toBe(false);
  } else {
    await verification;
    expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe('fresh');
  }
  expect(readFileSync(join(legacyDist, 'index.html'), 'utf8')).toBe('previous');
  expect(readdirSync(join(game, '.gm')).filter((name) => /^(fork-build|verify-dist)-/u.test(name))).toEqual([]);
});

it('starts the npm build with an empty output directory after installation', async () => {
  const root = tempDir('fork-npm-install-output-');
  const bin = join(root, 'bin');
  const game = join(root, 'game');
  const output = join(game, '.gm', 'out');
  mkdirSync(bin);
  mkdirSync(game);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(bin, 'npm'),
    '#!/bin/sh\nset -eu\nif [ "$1" = ci ]; then touch "$OGM_BUILD_OUTPUT_DIR/install.html"; fi\n',
    { mode: 0o755 },
  );

  await buildForkSnapshot(game, { PATH: `${bin}:/usr/bin:/bin`, HOME: root }, output);

  expect(readdirSync(output)).toEqual([]);
});

it('never launches the sandbox from a fork-controlled PATH entry', async () => {
  const root = tempDir('fork-launcher-');
  const game = join(root, 'game');
  const localBin = join(game, 'node_modules', '.bin');
  const hostBin = join(root, 'bin');
  mkdirSync(localBin, { recursive: true });
  mkdirSync(hostBin);
  writeFileSync(join(localBin, 'codex'), '#!/bin/sh\nexit 42\n', { mode: 0o755 });
  writeFileSync(join(localBin, 'sandbox-helper'), '#!/bin/sh\nexit 42\n', { mode: 0o755 });
  writeFileSync(join(hostBin, 'sandbox-helper'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(
    join(hostBin, 'codex'),
    '#!/bin/sh\nsandbox-helper || exit 42\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n',
    { mode: 0o755 },
  );
  writeFileSync(join(hostBin, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await expect(
    buildForkSnapshot(game, { PATH: `${localBin}:${hostBin}:/bin`, HOME: root }, join(game, '.gm', 'out')),
  ).resolves.toBeUndefined();
});

it('serializes standalone builds that share generated asset paths', async () => {
  const root = tempDir('fork-build-lock-');
  const game = join(root, 'game');
  const bin = join(root, 'bin');
  mkdirSync(game);
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nsleep 0.3\n', { mode: 0o755 });
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: root };
  const results = await Promise.allSettled([
    buildForkSnapshot(game, env, join(game, '.gm', 'out-a')),
    buildForkSnapshot(game, env, join(game, '.gm', 'out-b')),
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  expect(results.find((result) => result.status === 'rejected')).toMatchObject({
    reason: expect.objectContaining({ message: expect.stringContaining('another standalone build') }),
  });
});

it('preserves both versions when a generated asset changes during a build', async () => {
  const root = tempDir('fork-asset-conflict-');
  const game = join(root, 'game');
  const bin = join(root, 'bin');
  mkdirSync(join(game, 'public/a'), { recursive: true });
  mkdirSync(bin);
  const historyRoot = join(root, 'history');
  mkdirSync(historyRoot, { mode: 0o700 });
  execFileSync('git', ['-C', game, 'init', '-q']);
  writeFileSync(join(game, '.gitignore'), 'public/a/\n');
  writeFileSync(join(game, 'public/a/asset'), 'previous');
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nif [ "$1" = ci ]; then exit 0; fi\nprintf current > public/a/asset\n', {
    mode: 0o755,
  });
  await expect(
    buildForkSnapshot(game, { PATH: `${bin}:/usr/bin:/bin`, HOME: root }, join(game, '.gm/out')),
  ).rejects.toThrow('set OGM_FORK_ASSET_HISTORY_DIR');
  expect(readFileSync(join(game, 'public/a/asset'), 'utf8')).toBe('previous');
  const history = await buildForkSnapshot(
    game,
    { PATH: `${bin}:/usr/bin:/bin`, HOME: root, OGM_FORK_ASSET_HISTORY_DIR: historyRoot },
    join(game, '.gm/out'),
  );
  expect(readFileSync(join(game, 'public/a/asset'), 'utf8')).toBe('current');
  expect(history).toBeDefined();
  expect(readFileSync(join(history!, 'public/a/asset'), 'utf8')).toBe('previous');
  rmSync(game, { recursive: true, force: true });
  expect(readFileSync(join(history!, 'public/a/asset'), 'utf8')).toBe('previous');
});

it('hides configured asset stores and their real paths from the fork build', async () => {
  const root = tempDir('fork-protected-assets-');
  const game = join(root, 'game');
  const bin = join(root, 'bin');
  const assets = join(root, 'assets');
  const alias = join(root, 'assets-link');
  const blob = join(root, 'blob');
  const history = join(root, 'history');
  const config = join(root, 'profile.toml');
  for (const dir of [game, bin, assets, blob]) mkdirSync(dir);
  mkdirSync(history, { mode: 0o700 });
  writeFileSync(join(history, 'sentinel'), 'previous private output');
  symlinkSync(assets, alias);
  writeFileSync(
    join(bin, 'codex'),
    `#!/bin/sh\ncp "$CODEX_HOME/config.toml" ${JSON.stringify(config)}\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'npm'),
    '#!/bin/sh\nset -eu\ntest -z "${OGM_FORK_ASSET_HISTORY_DIR+x}"\ncase "$OGM_ASSETS_ROOT" in "$PWD"/.gm/fork-build-*/assets) ;; *) exit 1 ;; esac\n[ "$OGM_PUBLISH_STAGED_ASSETS" = "$OGM_ASSETS_ROOT" ]\n[ -d "$OGM_ASSETS_ROOT/packs" ]\n[ "$OGM_BLOB_ROOT" = "$OGM_ASSETS_ROOT/blob-store" ]\n[ -d "$GM_ASSET_CACHE_DIR" ]\n',
    { mode: 0o755 },
  );
  await buildForkSnapshot(
    game,
    {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      HOME: root,
      OGM_ASSETS_ROOT: alias,
      OGM_BLOB_ROOT: blob,
      OGM_FORK_ASSET_HISTORY_DIR: history,
    },
    join(game, '.gm', 'out'),
  );
  const profile = readFileSync(config, 'utf8');
  for (const path of [assets, alias, blob, history]) expect(profile).toContain(`${JSON.stringify(path)} = "deny"`);
});

it('stages only the locked library assets for a standalone build', async () => {
  const root = tempDir('fork-staged-assets-');
  const game = join(root, 'game');
  const bin = join(root, 'bin');
  mkdirSync(game);
  mkdirSync(bin);
  execFileSync('git', ['-C', game, 'init', '-q']);
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
  const library = preparedLibrary();
  const used = await useOrc(game, library);
  expect(used.code, used.err.join('\n')).toBe(0);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    join(bin, 'pnpm'),
    '#!/bin/sh\nset -eu\ntest "$(cat "$OGM_ASSETS_ROOT/packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/character-orc.glb")" = orc-bytes\ntest ! -e "$OGM_ASSETS_ROOT/packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/wall.glb"\n',
    { mode: 0o755 },
  );
  await expect(
    buildForkSnapshot(
      game,
      { PATH: `${bin}:/usr/bin:/bin`, HOME: root, OGM_ASSETS_ROOT: library },
      join(game, '.gm/out'),
      undefined,
      'pnpm',
    ),
  ).resolves.toBeUndefined();
});

it('requires independent authorization for blob entries in a fork lockfile', async () => {
  const game = tempDir('fork-blob-grant-');
  const bin = tempDir('fork-blob-bin-');
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'chunky-low-poly',
      pov: 'iso',
      assets: [
        {
          id: 't3:demo/portrait',
          sha256: 'a'.repeat(64),
          path: 'source-assets/portrait.png',
          source: 'blob',
          license: 'LicenseRef-made-by-agent',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          added: '2026-12-04',
        },
      ],
    }),
  );
  await expect(
    buildForkSnapshot(game, { PATH: `${bin}:/usr/bin:/bin`, HOME: game }, join(game, '.gm/out')),
  ).rejects.toThrow('has no trusted per-game authorization');
});
