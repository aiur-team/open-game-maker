import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  constants,
  cpSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { CommandError } from './command.js';
import {
  publishSandboxEnv,
  sandboxExecutable,
  sandboxPath,
  trustedExecutable,
  writePublishSandbox,
} from './publish-sandbox.js';
import { stagePublishAssets, stagingError } from './publish-assets.js';

const FORK_BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const AIUR_RUNTIME_DIRS = ['.aiur-runtime', 'logs'];
const AIUR_LOCAL_SETTINGS = '.claude/settings.local.json';

/** Hold the build lock until the parent closes the helper's stdin. */
export function forkLockCommand(path: string, workspaces: string[], hostPath: string): [string, string[]] {
  const flock = trustedExecutable('flock', workspaces, hostPath);
  const shell = trustedExecutable('sh', workspaces, hostPath);
  const cat = trustedExecutable('cat', workspaces, hostPath);
  return [flock, ['-n', path, shell, '-c', 'printf locked; exec "$1" >/dev/null', 'sh', cat]];
}

/** A repository-root game may opt into its own lockfile and build script. */
export function forkBuildRecipe(root: string, game: string): { packageManager: 'npm' } | null {
  if (resolve(root) !== resolve(game)) return null;
  const file = join(game, '.ogm-build.json');
  let value: unknown;
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 8192) throw new Error();
    const contents = Buffer.alloc(8193);
    const length = readSync(fd, contents, 0, contents.length, null);
    if (length > 8192) throw new Error();
    value = JSON.parse(contents.subarray(0, length).toString('utf8')) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CommandError('invalid .ogm-build.json');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== 'version' && key !== 'packageManager') ||
    !('version' in value) ||
    value.version !== 1 ||
    !('packageManager' in value) ||
    value.packageManager !== 'npm'
  )
    throw new CommandError('unsupported .ogm-build.json recipe');
  if (!existsSync(join(game, 'package-lock.json')) && !existsSync(join(game, 'npm-shrinkwrap.json')))
    throw new CommandError('npm build recipe needs package-lock.json or npm-shrinkwrap.json');
  return { packageManager: 'npm' };
}

type GamePackage = {
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
  optionalDependencies?: Record<string, unknown>;
  peerDependencies?: Record<string, unknown>;
  scripts?: {
    build?: string;
    'build:live'?: string;
    test?: string;
    'ogm:test-build'?: string;
    'build:verify'?: unknown;
  };
};

/** Read standalone package metadata without following a link or waiting on a special file. */
export function readGamePackage(game: string, standalone: boolean): GamePackage {
  const file = join(game, 'package.json');
  if (!standalone) return JSON.parse(readFileSync(file, 'utf8')) as GamePackage;
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('invalid package file');
    return JSON.parse(readFileSync(fd, 'utf8')) as GamePackage;
  } catch {
    throw new CommandError('standalone package.json must be a regular JSON file');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Do not read or package links and special files supplied by a build. */
export function assertRegularBuildFiles(directory: string, label: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new CommandError(`${label} cannot contain symbolic links`);
    if (stat.isDirectory()) assertRegularBuildFiles(path, label);
    else if (!stat.isFile()) throw new CommandError(`${label} may contain only regular files`);
    else if (stat.nlink !== 1) throw new CommandError(`${label} cannot contain hard links`);
  }
}

/** Validate optional repository metadata before copying it into a fork artifact. */
export function hasForkMetadataFile(game: string, file: string, operation: 'preview' | 'publish'): boolean {
  const source = join(game, file);
  const stat = lstatSync(source, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync(source) !== join(realpathSync(game), file))
    throw new CommandError(`fork ${operation} metadata must be a regular file inside its workspace: ${file}`);
  return true;
}

/** Reject a build that substituted a link for the fresh output directory or one of its parents. */
export function assertForkBuildOutput(game: string, output: string): void {
  try {
    const path = relative(resolve(game), resolve(output));
    if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new Error();
    if (!lstatSync(output).isDirectory() || realpathSync(output) !== resolve(realpathSync(game), path))
      throw new Error();
  } catch {
    throw new CommandError('fork build output must be a real directory inside its workspace');
  }
}

/** Create a directory below a fork without traversing workspace-controlled symbolic links. */
export function ensureForkDirectory(game: string, directory: string): void {
  const local = relative(resolve(game), resolve(directory));
  if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local))
    throw new CommandError('unsafe fork scratch directory');
  let current = resolve(game);
  for (const part of local.split(sep)) {
    current = join(current, part);
    try {
      if (!lstatSync(current).isDirectory()) throw new Error();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new CommandError('unsafe fork scratch directory');
      mkdirSync(current);
    }
  }
}

function unignoredGeneratedFiles(root: string, git: string, path: string): string[] {
  if (!existsSync(join(root, '.git'))) return [];
  const result = spawnSync(
    git,
    ['-C', root, 'ls-files', '-z', '--others', '--exclude-standard', '--', 'public/a', 'public/assets'],
    { encoding: 'utf8', env: { PATH: path } },
  );
  if (result.status !== 0) throw new CommandError('cannot inspect untracked asset files');
  return result.stdout.split('\0').filter(Boolean);
}

function unignoredAssetError(files: string[]): CommandError {
  return new CommandError(
    `untracked asset files: ${files.slice(0, 5).join(', ')}; commit source files or ignore/remove generated output before review`,
  );
}

function sameFile(left: string, right: string): boolean {
  try {
    const a = lstatSync(left);
    const b = lstatSync(right);
    if (a.isSymbolicLink() || b.isSymbolicLink())
      return a.isSymbolicLink() && b.isSymbolicLink() && readlinkSync(left) === readlinkSync(right);
    if (!a.isFile() || !b.isFile() || a.size !== b.size || a.mode !== b.mode) return false;
    const first = openSync(left, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const second = openSync(right, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const x = Buffer.alloc(65536);
        const y = Buffer.alloc(65536);
        while (true) {
          const n = readSync(first, x, 0, x.length, null);
          const m = readSync(second, y, 0, y.length, null);
          if (n !== m || !x.subarray(0, n).equals(y.subarray(0, m))) return false;
          if (n === 0) return true;
        }
      } finally {
        closeSync(second);
      }
    } finally {
      closeSync(first);
    }
  } catch {
    return false;
  }
}
/** A fork review's SHA must identify the source that was actually built. */
export function assertForkRevision(
  root: string,
  sha: string,
  allowGeneratedAssets = false,
  env: NodeJS.ProcessEnv = {},
): void {
  const path = sandboxPath([root], env.PATH ?? '/usr/bin:/bin');
  const git = trustedExecutable('git', [root], path);
  const gitOptions = { encoding: 'utf8' as const, env: { PATH: path } };
  const unignored = unignoredGeneratedFiles(root, git, path);
  if (!allowGeneratedAssets && unignored.length) throw unignoredAssetError(unignored);
  const head = spawnSync(git, ['-C', root, 'rev-parse', '--verify', 'HEAD'], gitOptions);
  // Runtime exclusions apply only to untracked files; tracked source must always match the recorded SHA.
  const tracked = spawnSync(git, ['-C', root, 'diff', '--quiet', 'HEAD', '--'], gitOptions);
  const status = spawnSync(
    git,
    [
      '-C',
      root,
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      '.',
      ...['context', 'preview', 'tmp', 'live', 'cache', 'inbox', 'outbox', 'asset-history'].map(
        (name) => `:(exclude).gm/${name}/**`,
      ),
      ':(exclude).gm/fork-build.lock',
      ':(exclude)node_modules/**',
      ...(allowGeneratedAssets ? [':(exclude)public/a/**', ':(exclude)public/assets/**'] : []),
      ...['.claude', '.codex', '.agents'].flatMap((name) => [
        `:(exclude)${name}/skills/gm-*`,
        `:(exclude)${name}/skills/gm-*/**`,
      ]),
    ],
    gitOptions,
  );
  const ignored = spawnSync(
    git,
    [
      '-C',
      root,
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--',
      '.',
      ':(exclude).gm/**',
      ':(exclude)node_modules/**',
      ':(exclude)public/a/**',
      ':(exclude)public/assets/**',
      ...AIUR_RUNTIME_DIRS.map((name) => `:(exclude)${name}/**`),
      `:(exclude)${AIUR_LOCAL_SETTINGS}`,
      ...['.claude', '.codex', '.agents'].flatMap((name) => [
        `:(exclude)${name}/skills/gm-*`,
        `:(exclude)${name}/skills/gm-*/**`,
      ]),
    ],
    gitOptions,
  );
  if (
    head.status !== 0 ||
    head.stdout.trim() !== sha ||
    tracked.status !== 0 ||
    status.status !== 0 ||
    status.stdout.trim() ||
    ignored.status !== 0 ||
    ignored.stdout.trim()
  )
    throw new CommandError('commit the standalone game source before creating a review preview');
}

/** Install and build a fork in a network-off sandbox with no host credentials in its environment. */
export async function buildForkSnapshot(
  game: string,
  env: NodeJS.ProcessEnv,
  output: string,
  timeout = FORK_BUILD_TIMEOUT_MS,
  manager: 'npm' | 'pnpm' = 'npm',
  pnpmBuildArgs?: readonly string[],
): Promise<string | undefined> {
  const roots = [game];
  if (env.OGM_FORK_ASSET_HISTORY_DIR && existsSync(env.OGM_FORK_ASSET_HISTORY_DIR))
    roots.push(env.OGM_FORK_ASSET_HISTORY_DIR);
  const hostPath = sandboxPath(roots, env.PATH ?? '/usr/bin:/bin');
  const sandbox = sandboxExecutable(roots, hostPath);
  const hostGit = trustedExecutable('git', roots, hostPath);
  const gm = join(game, '.gm');
  const [lock, lockArgs] = forkLockCommand(gm, roots, hostPath);
  ensureForkDirectory(game, gm);
  const scratch = mkdtempSync(join(gm, 'fork-build-'));
  const profile = join(scratch, 'profile');
  const runtime = join(scratch, 'runtime');
  const cache = join(gm, 'cache', 'npm');
  const verifyDist = manager === 'pnpm' && pnpmBuildArgs ? join(game, 'dist') : undefined;
  let distBackupDir: string | undefined;
  let distBackup: string | undefined;
  let clearVerifyDist = false;
  let history: string | undefined;
  let historyRoot: string | undefined;
  const configuredHistoryRoot = (): string => {
    const configured = env.OGM_FORK_ASSET_HISTORY_DIR;
    if (!configured || !isAbsolute(configured))
      throw new CommandError(
        'set OGM_FORK_ASSET_HISTORY_DIR to a persistent, owner-only directory before building over assets',
      );
    const candidate = resolve(configured);
    try {
      const stat = lstatSync(candidate);
      const inside = (path: string) =>
        path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
      const protectedRoots = [game, env.OGM_ASSETS_ROOT, env.OGM_BLOB_ROOT, env.GM_ASSET_CACHE_DIR]
        .filter((value): value is string => Boolean(value))
        .map((value) => resolve(game, value))
        .map((value) => (existsSync(value) ? realpathSync(value) : value));
      const overlaps = protectedRoots.some(
        (root) => inside(relative(root, candidate)) || inside(relative(candidate, root)),
      );
      if (
        !stat.isDirectory() ||
        realpathSync(candidate) !== candidate ||
        (stat.mode & 0o077) !== 0 ||
        (process.getuid && stat.uid !== process.getuid()) ||
        overlaps
      )
        throw new Error();
      return candidate;
    } catch {
      throw new CommandError(
        'OGM_FORK_ASSET_HISTORY_DIR must be a writable, owner-only directory outside the workspace',
      );
    }
  };
  const historyDir = (): string => {
    if (history) return history;
    historyRoot ??= configuredHistoryRoot();
    try {
      history = mkdtempSync(join(historyRoot, 'fork-build-'));
      return history;
    } catch {
      throw new CommandError(
        'OGM_FORK_ASSET_HISTORY_DIR must be a writable, owner-only directory outside the workspace',
      );
    }
  };
  const publicDir = join(game, 'public');
  const saved: { source: string; backup: string }[] = [];
  const savedTracked: { source: string; backup: string }[] = [];
  const guard = spawn(lock, lockArgs, {
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: hostPath },
  });
  const guardDone = new Promise<void>((done) => {
    guard.once('close', () => done());
    guard.once('error', () => done());
  });
  const interrupt = new AbortController();
  const signal = interrupt.signal;
  const stop = () => interrupt.abort(new CommandError('standalone build interrupted'));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  let failure: unknown;
  let failed = false;
  try {
    const locked = await new Promise<boolean>((done) => {
      guard.stdout.once('data', () => done(true));
      guard.once('close', () => done(false));
      guard.once('error', () => done(false));
    });
    signal.throwIfAborted();
    if (!locked) throw new CommandError('another standalone build is already running');
    if (env.OGM_FORK_ASSET_HISTORY_DIR) historyRoot = configuredHistoryRoot();
    if (existsSync(join(game, '.git'))) {
      for (const args of [
        ['diff', '--quiet', '--', 'public/a', 'public/assets'],
        ['diff', '--cached', '--quiet', '--', 'public/a', 'public/assets'],
      ]) {
        const result = spawnSync(hostGit, ['-C', game, ...args], { env: { PATH: hostPath } });
        if (result.status === 1)
          throw new CommandError('commit tracked changes in public/a or public/assets before building');
        if (result.status !== 0) throw new CommandError('cannot inspect tracked asset changes');
      }
    }
    const unignoredBefore = unignoredGeneratedFiles(game, hostGit, hostPath);
    if (unignoredBefore.length) throw unignoredAssetError(unignoredBefore);
    if (existsSync(join(game, '.git'))) {
      const tracked = spawnSync(hostGit, ['-C', game, 'ls-files', '-z', '--', 'public/a', 'public/assets'], {
        encoding: 'utf8',
        env: { PATH: hostPath },
      });
      if (tracked.status !== 0) throw new CommandError('cannot inspect tracked asset files');
      for (const name of tracked.stdout.split('\0').filter(Boolean)) {
        if (!['public/a', 'public/assets'].some((prefix) => name === prefix || name.startsWith(`${prefix}/`)))
          throw new CommandError('unsafe tracked asset path');
        const source = resolve(game, name);
        if (relative(game, source) !== name) throw new CommandError('unsafe tracked asset path');
        ensureForkDirectory(game, dirname(source));
        const stat = lstatSync(source);
        if (!stat.isFile() && !stat.isSymbolicLink()) throw new CommandError('unsafe tracked asset file');
        const backup = join(historyDir(), 'previous-tracked', name);
        mkdirSync(dirname(backup), { recursive: true });
        cpSync(source, backup, { dereference: false, verbatimSymlinks: true, preserveTimestamps: true });
        savedTracked.push({ source, backup });
      }
    }
    for (const dir of [profile, runtime]) mkdirSync(dir);
    ensureForkDirectory(game, cache);
    if (verifyDist) {
      const local = relative(gm, output);
      if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local))
        throw new CommandError('verification output must be below .gm');
      ensureForkDirectory(game, dirname(output));
      if (lstatSync(output, { throwIfNoEntry: false })) throw new CommandError('verification output already exists');
    } else {
      ensureForkDirectory(game, output);
    }
    if (existsSync(publicDir)) {
      if (!lstatSync(publicDir).isDirectory()) throw new CommandError('unsafe public asset directory');
      if (existsSync(join(publicDir, 'a')) || existsSync(join(publicDir, 'assets'))) {
        const ignored = spawnSync(
          hostGit,
          [
            '-C',
            game,
            'ls-files',
            '-z',
            '--others',
            '--ignored',
            '--exclude-standard',
            '--',
            'public/a',
            'public/assets',
          ],
          { encoding: 'utf8', env: { PATH: hostPath } },
        );
        if (ignored.status !== 0) throw new CommandError('cannot identify generated asset files');
        for (const name of ignored.stdout.split('\0').filter(Boolean)) {
          if (!name.startsWith('public/a/') && !name.startsWith('public/assets/'))
            throw new CommandError('unsafe generated asset path');
          const source = resolve(game, name);
          const local = relative(game, source);
          if (local !== name || local.startsWith(`..${sep}`)) throw new CommandError('unsafe generated asset path');
          ensureForkDirectory(game, dirname(source));
          const stat = lstatSync(source);
          if (!stat.isFile() && !stat.isSymbolicLink()) throw new CommandError('unsafe generated asset file');
          const backup = join(historyDir(), 'previous-assets', local);
          mkdirSync(dirname(backup), { recursive: true });
          cpSync(source, backup, {
            dereference: false,
            verbatimSymlinks: true,
            preserveTimestamps: true,
            force: false,
            errorOnExist: true,
          });
          saved.push({ source, backup });
        }
      }
    }
    // All originals are durable before the first workspace mutation or game command.
    for (const { source, backup } of [...savedTracked, ...saved])
      if (!sameFile(source, backup)) throw new CommandError('asset changed while saving it');
    // Verification scripts may use the legacy root dist. Keep its previous generation out of the sandbox.
    if (verifyDist) {
      if (lstatSync(verifyDist, { throwIfNoEntry: false })) {
        assertForkBuildOutput(game, verifyDist);
        distBackupDir = mkdtempSync(join(gm, 'verify-dist-'));
        const previous = join(distBackupDir, 'dist');
        renameSync(verifyDist, previous);
        distBackup = previous;
      }
      clearVerifyDist = true;
    }
    for (const { source } of saved) unlinkSync(source);
    // Keep other worker runtime data out of fork code; only its npm cache and output are writable carve-outs.
    const denied = readdirSync(gm)
      .map((name) => join(gm, name))
      .filter((path) => path !== scratch);
    if (historyRoot) denied.push(historyRoot);
    denied.push(...['.claude', '.codex', '.agents'].map((name) => join(game, name, 'skills')).filter(existsSync));
    denied.push(...[...AIUR_RUNTIME_DIRS, AIUR_LOCAL_SETTINGS].map((name) => join(game, name)).filter(existsSync));
    for (const value of [env.OGM_ASSETS_ROOT, env.OGM_BLOB_ROOT, env.GM_ASSET_CACHE_DIR]) {
      if (!value) continue;
      const path = resolve(game, value);
      const roots = existsSync(path) ? [path, realpathSync(path)] : [path];
      for (const root of roots) {
        const fromRoot = relative(root, game);
        if (!fromRoot || (fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot)))
          throw new CommandError('fork workspace overlaps a protected asset directory');
        denied.push(root);
      }
    }
    const home = env.HOME || homedir();
    const stagedAssets = join(scratch, 'assets');
    const assetCache = join(scratch, 'asset-cache');
    mkdirSync(assetCache);
    try {
      await stagePublishAssets(
        game,
        stagedAssets,
        env.OGM_ASSETS_ROOT ? resolve(game, env.OGM_ASSETS_ROOT) : null,
        null,
      );
    } catch (error) {
      throw new CommandError(stagingError(error));
    }
    writePublishSandbox(profile, home, game, game, denied, verifyDist ? [cache] : [output, cache]);
    const childEnv = publishSandboxEnv(
      {
        ...env,
        PATH: hostPath,
        HOME: home,
        TMPDIR: runtime,
        XDG_RUNTIME_DIR: runtime,
        NODE_ENV: 'production',
        OGM_BUILD_OUTPUT_DIR: verifyDist ?? output,
        OGM_ASSETS_ROOT: stagedAssets,
        OGM_PUBLISH_STAGED_ASSETS: stagedAssets,
        OGM_BLOB_ROOT: join(stagedAssets, 'blob-store'),
        GM_ASSET_CACHE_DIR: assetCache,
        npm_config_cache: cache,
        npm_config_logs_max: '0',
      },
      profile,
    );
    const buildScript = manager === 'pnpm' && !pnpmBuildArgs ? (readGamePackage(game, true).scripts?.build ?? '') : '';
    if (buildScript.includes('--outDir'))
      throw new CommandError('the build script must allow the isolated output directory');
    const commands =
      manager === 'npm'
        ? [
            ['ci', '--offline', '--include=dev', '--no-audit', '--no-fund'],
            ['run', 'build'],
          ]
        : [
            pnpmBuildArgs ?? [
              'run',
              'build',
              '--outDir',
              output,
              ...(buildScript.includes('--base') ? [] : ['--base=./']),
              ...(buildScript.includes('--mode') ? [] : ['--mode=published']),
            ],
          ];
    for (const args of commands) {
      signal.throwIfAborted();
      const label = args[0] === 'ci' ? 'install' : 'build';
      if (manager === 'npm' && label === 'build') {
        // Install lifecycle scripts can write output too. Only the explicit build should supply the artifact.
        ensureForkDirectory(game, output);
        rmSync(output, { recursive: true });
        mkdirSync(output);
      }
      await new Promise<void>((resolvePromise, rejectPromise) => {
        const child = spawn(
          sandbox,
          ['sandbox', '-P', 'gamebuilder', '--sandbox-state-disable-network', '-C', game, '--', manager, ...args],
          {
            cwd: game,
            env: childEnv,
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
        let outputText = '';
        let timedOut = false;
        let spawnError: Error | undefined;
        const capture = (chunk: Buffer) => {
          outputText = (outputText + chunk.toString()).slice(-65536);
        };
        child.stdout.on('data', capture);
        child.stderr.on('data', capture);
        const kill = () => {
          if (!child.pid) return;
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        };
        signal.addEventListener('abort', kill, { once: true });
        const timer = setTimeout(() => {
          timedOut = true;
          kill();
        }, timeout);
        child.once('error', (error) => {
          spawnError = error;
        });
        child.once('close', (code) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', kill);
          if (signal.aborted) rejectPromise(signal.reason);
          else if (code === 0 && !timedOut) resolvePromise();
          else
            rejectPromise(
              new CommandError(
                `fork ${label} failed: ${timedOut ? 'timed out' : spawnError?.message || outputText || 'no output'}`,
              ),
            );
        });
      });
    }
    const newUnignored = unignoredGeneratedFiles(game, hostGit, hostPath);
    if (newUnignored.length) throw unignoredAssetError(newUnignored);
    if (savedTracked.length) {
      const tracked = spawnSync(hostGit, ['-C', game, 'diff', '--quiet', '--', 'public/a', 'public/assets'], {
        env: { PATH: hostPath },
      });
      if (tracked.status === 1) throw new CommandError('build changed tracked asset source');
      if (tracked.status !== 0) throw new CommandError('cannot verify tracked asset source');
    }
    if (verifyDist) {
      assertForkBuildOutput(game, verifyDist);
      assertRegularBuildFiles(verifyDist, 'fork verification builds');
      assertForkBuildOutput(game, dirname(output));
      if (lstatSync(output, { throwIfNoEntry: false })) throw new CommandError('verification output already exists');
      renameSync(verifyDist, output);
      clearVerifyDist = false;
    }
  } catch (error) {
    failed = true;
    failure = error;
  }
  let keepScratch = false;
  let archive: string | undefined;
  try {
    for (const { source, backup } of saved) {
      ensureForkDirectory(game, dirname(source));
      try {
        lstatSync(source);
        // The current generation stays in place; the pre-build copy is already durable.
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        cpSync(backup, source, {
          dereference: false,
          verbatimSymlinks: true,
          preserveTimestamps: true,
          force: false,
          errorOnExist: true,
        });
      }
    }
    for (const { source, backup } of savedTracked) {
      ensureForkDirectory(game, dirname(source));
      if (!sameFile(source, backup)) throw new Error('tracked file changed');
    }
    if (saved.length) {
      archive = join(history!, 'previous-assets');
    } else if (savedTracked.length) archive = history;
  } catch {
    keepScratch = true;
  }
  let distRestoreError: CommandError | undefined;
  if (verifyDist) {
    try {
      if (clearVerifyDist) rmSync(verifyDist, { recursive: true, force: true });
      if (distBackup) {
        assertForkBuildOutput(game, distBackup);
        if (lstatSync(verifyDist, { throwIfNoEntry: false })) throw new Error('dist was replaced');
        renameSync(distBackup, verifyDist);
        distBackup = undefined;
      }
      if (distBackupDir) rmdirSync(distBackupDir);
    } catch {
      distRestoreError = new CommandError(
        distBackup
          ? `could not restore previous dist; recover it from ${distBackup}`
          : 'could not clean verification dist',
      );
    }
  }
  try {
    rmSync(scratch, { recursive: true, force: true });
    if (history && !keepScratch && saved.length === 0 && savedTracked.length === 0)
      rmSync(history, { recursive: true, force: true });
  } catch (error) {
    if (!failed) {
      failed = true;
      failure = error;
    }
  }
  try {
    guard.stdin.end();
    await guardDone;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
  if (distRestoreError) throw distRestoreError;
  if (keepScratch)
    throw new CommandError(`could not restore previous generated assets; copies are saved under ${history}`);
  if (failed) {
    if (archive && failure instanceof Error)
      throw new CommandError(`${failure.message}\nprevious generated assets kept at ${archive}`);
    throw failure;
  }
  signal.throwIfAborted();
  return archive;
}
