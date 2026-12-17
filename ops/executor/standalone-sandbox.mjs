import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stageReadyRuntime } from './standalone-ready-runtime.mjs';

function protectedRoots(home, configured) {
  const roots = [
    join(home, 'games/open-game-maker-2000/assets-local'),
    join(home, '.local/share/ogm/blobs'),
    join(home, 'games'),
    join(home, 'github'),
    join(home, '.aiur'),
    process.env.XDG_RUNTIME_DIR,
    process.getuid ? `/run/user/${process.getuid()}` : undefined,
    configured.OGM_ASSETS_ROOT,
    configured.OGM_BLOB_ROOT,
  ].filter(Boolean);
  if (roots.some((root) => !isAbsolute(root))) throw new Error('host asset and blob roots must be absolute');
  // Bubblewrap cannot mask a symlink itself; masking its physical target also blocks access through aliases.
  return [...new Set(roots.map((root) => (existsSync(root) ? realpathSync(root) : resolve(root))))];
}

function inside(parent, child) {
  const part = relative(parent, child);
  return !part || (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part));
}

function registeredRoots(data) {
  if (!data || !isAbsolute(data)) throw new Error('host game registry is unavailable');
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'), { readOnly: true });
  try {
    return db
      .prepare('select checkout_path from game_daemons')
      .all()
      .map((row) => {
        if (typeof row.checkout_path !== 'string' || !isAbsolute(row.checkout_path))
          throw new Error('registered game checkout is invalid');
        return existsSync(row.checkout_path) ? realpathSync(row.checkout_path) : resolve(row.checkout_path);
      });
  } finally {
    db.close();
  }
}

function dependencySeed(home, manager, target) {
  const repoHash = createHash('sha256').update(target.repo.toLowerCase()).digest('hex');
  const seed = join(home, '.config/ogm', manager === 'npm' ? 'npm-cache' : 'pnpm-ci-store', repoHash, target.slug);
  const info = statSync(seed);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    realpathSync(seed) !== resolve(seed)
  )
    throw new Error('standalone CI dependency seed must be private and host-owned');
  return seed;
}

export async function prepareSandbox(tree, state, target) {
  const { publishSandboxEnv, sandboxExecutable, sandboxPath, trustedExecutable, writePublishSandbox } =
    await import('../../packages/gm-cli/dist/publish-sandbox.js');
  const { hostEnv } = await import('../../packages/gm-cli/dist/commands/publish/index.js');
  const { forkBuildRecipe } = await import('../../packages/gm-cli/dist/fork-build.js');
  const { readApiEnv } = await import('../bin/release-check-host.ts');
  const home = homedir();
  const workspaces = [target.checkout, tree];
  const safePath = sandboxPath(workspaces, process.env.PATH ?? '/usr/bin:/bin');
  const manager = forkBuildRecipe(tree, tree) ? 'npm' : 'pnpm';
  const executable = trustedExecutable(manager, workspaces, safePath);
  const node = trustedExecutable('node', workspaces, safePath);
  const launcher = sandboxExecutable(workspaces, safePath);
  const systemd = trustedExecutable('systemd-run', workspaces, safePath);
  const envCommand = trustedExecutable('env', workspaces, safePath);
  const flock = trustedExecutable('flock', workspaces, safePath);
  const roots = protectedRoots(home, hostEnv({ env: process.env }, home));
  const data = process.env.OGM_DATA_DIR || readApiEnv().OGM_DATA_DIR;
  roots.push(...registeredRoots(data), existsSync(data) ? realpathSync(data) : resolve(data));
  roots.push(target.checkout);
  if (roots.some((root) => inside(root, tree) || inside(tree, root) || inside(root, state) || inside(state, root)))
    throw new Error('candidate workspace overlaps a host asset store');
  const seed = dependencySeed(home, manager, target);
  const scratch = mkdtempSync(join(state, 'sandbox-work-'));
  const profile = join(scratch, 'sandbox');
  const temp = join(scratch, 'tmp');
  const store = join(scratch, `${manager}-store`);
  const ready = join(scratch, 'ready');
  try {
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    mkdirSync(temp, { recursive: true, mode: 0o700 });
    cpSync(seed, store, { recursive: true, mode: constants.COPYFILE_FICLONE, errorOnExist: true });
    mkdirSync(join(store, 'projects'), { recursive: true });
    writePublishSandbox(
      profile,
      home,
      state,
      tree,
      roots,
      [temp],
      manager === 'pnpm' ? store : undefined,
      manager === 'npm' ? store : undefined,
    );
    const env = publishSandboxEnv(
      {
        PATH: safePath,
        HOME: home,
        TMPDIR: temp,
        XDG_RUNTIME_DIR: temp,
        CI: 'true',
        NODE_ENV: 'production',
        ...(manager === 'npm' ? { OGM_BUILD_OUTPUT_DIR: join(tree, 'dist') } : {}),
        ...(manager === 'npm'
          ? { npm_config_cache: store, npm_config_logs_max: '0' }
          : { npm_config_store_dir: store }),
        COREPACK_HOME: process.env.COREPACK_HOME,
        PNPM_HOME: process.env.PNPM_HOME,
        GM_VERIFY_SOFTWARE_GL: process.env.GM_VERIFY_SOFTWARE_GL,
      },
      profile,
    );
    return {
      env,
      launcher,
      node,
      executable,
      manager,
      store,
      temp,
      systemd,
      envCommand,
      flock,
      hostEnv: { ...process.env, PATH: safePath },
      scratch,
      cleanup() {
        rmSync(scratch, { recursive: true, force: true });
      },
      prepareReady(snapshot, runtime) {
        mkdirSync(ready, { mode: 0o700 });
        cpSync(snapshot, join(ready, 'dist'), { recursive: true, errorOnExist: true });
        writePublishSandbox(
          profile,
          home,
          state,
          tree,
          roots,
          [temp, ready, ...(runtime ? [runtime] : [])],
          manager === 'pnpm' ? store : undefined,
          manager === 'npm' ? store : undefined,
        );
        return ready;
      },
    };
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}

function scoped(systemd, envCommand, hostEnv, flock, lock, launcher, args, options) {
  const clean = Object.entries(options.env).map(([key, value]) => `${key}=${value}`);
  execFileSync(
    systemd,
    [
      '--user',
      '--scope',
      '--slice=ogm-heavy.slice',
      '--property=MemoryMax=4G',
      '--property=TasksMax=512',
      '--property=RuntimeMaxSec=1800',
      '--quiet',
      '--',
      envCommand,
      '-i',
      ...clean,
      flock,
      '-x',
      lock,
      launcher,
      ...args,
    ],
    { ...options, env: hostEnv },
  );
}

function runGate(sandbox, lock, cwd, profile, command) {
  const test = profile === 'gametest';
  scoped(
    sandbox.systemd,
    sandbox.envCommand,
    sandbox.hostEnv,
    sandbox.flock,
    lock,
    sandbox.launcher,
    [
      'sandbox',
      '-P',
      profile,
      ...(test ? [] : ['--sandbox-state-disable-network']),
      '-C',
      cwd,
      '--',
      ...(test ? ['unshare', '-rn', 'sh', '-c', 'ip link set lo up; exec "$@"', 'sh'] : []),
      ...command,
    ],
    { cwd, env: sandbox.env, stdio: ['ignore', 2, 2], timeout: 1_860_000 },
  );
}

/** Run untrusted game scripts in the same offline profiles as the publisher. */
export async function rootGates(tree, state, target, verifySource, workerLock) {
  const { assertForkBuildOutput, assertRegularBuildFiles, readGamePackage } =
    await import('../../packages/gm-cli/dist/fork-build.js');
  const { publishBuildHash } = await import('../../packages/gm-cli/dist/publish-build-hash.js');
  const { publishBuildArgs } = await import('../../packages/gm-cli/dist/publish-build-args.js');
  const { safePublishTestScript } = await import('../../packages/gm-cli/dist/publish-test-script.js');
  const sandbox = await prepareSandbox(tree, state, target);
  try {
    const { executable, manager } = sandbox;
    const pkg = readGamePackage(tree, true);
    if (!pkg.scripts?.build || !pkg.scripts?.test) throw new Error('standalone game needs build and test scripts');
    const needsTestBuild = /^\s*gm\s+test(?:\s|$)/u.test(pkg.scripts.test);
    if (
      needsTestBuild &&
      (!safePublishTestScript(pkg.scripts.test) || (manager === 'npm' && !pkg.scripts['ogm:test-build']))
    )
      throw new Error('standalone gm test requires the publisher test configuration');
    const steps = [
      [
        'install',
        manager === 'npm'
          ? ['ci', '--offline', '--include=dev', '--no-audit', '--no-fund']
          : ['install', '--offline', '--frozen-lockfile'],
      ],
      ['typecheck', ['run', 'typecheck']],
      ['lint', ['run', 'lint']],
      ['build', publishBuildArgs(pkg.scripts.build, true, manager === 'npm')],
      [
        'test',
        [
          'run',
          'test',
          ...(needsTestBuild && manager === 'npm' ? ['--'] : []),
          ...(needsTestBuild ? ['--out', join(sandbox.temp, 'test-reports')] : []),
        ],
      ],
    ];
    const dist = join(tree, 'dist');
    const outputHash = () => {
      assertForkBuildOutput(tree, dist);
      assertRegularBuildFiles(dist, 'standalone CI builds');
      return publishBuildHash(dist);
    };
    const snapshot = join(sandbox.scratch, 'production-dist');
    let built, testBuild;
    for (const [step, args] of steps) {
      if (step === 'build') rmSync(dist, { recursive: true, force: true });
      if (step === 'test' && needsTestBuild) {
        rmSync(dist, { recursive: true, force: true });
        const testArgs =
          manager === 'npm' ? ['run', 'ogm:test-build'] : ['exec', 'vite', 'build', '--mode', 'test', '--base=./'];
        runGate(sandbox, workerLock, tree, 'gamebuilder', [executable, ...testArgs]);
        verifySource();
        testBuild = outputHash();
      }
      const test = step === 'test';
      const profileName = test
        ? 'gametest'
        : step === 'install'
          ? manager === 'npm'
            ? 'npminstall'
            : 'gameinstall'
          : 'gamebuilder';
      runGate(sandbox, workerLock, tree, profileName, [executable, ...args]);
      verifySource();
      if (step === 'build') {
        built = outputHash();
        cpSync(dist, snapshot, { recursive: true, errorOnExist: true });
        if (publishBuildHash(snapshot) !== built) throw new Error('production snapshot changed');
      }
      if (step === 'test' && outputHash() !== (needsTestBuild ? testBuild : built))
        throw new Error('test changed the checked build');
    }
    const trusted = stageReadyRuntime(sandbox.scratch);
    const ready = sandbox.prepareReady(snapshot, trusted.runtime);
    runGate(sandbox, workerLock, ready, 'gametest', [sandbox.node, trusted.entry, 'check', 'boot']);
    verifySource();
    assertForkBuildOutput(ready, join(ready, 'dist'));
    assertRegularBuildFiles(join(ready, 'dist'), 'standalone ready builds');
    if (publishBuildHash(join(ready, 'dist')) !== built || outputHash() !== (needsTestBuild ? testBuild : built))
      throw new Error('ready gate changed a checked build');
    return [...steps.map(([step]) => step), 'ready'];
  } finally {
    sandbox.cleanup();
  }
}
