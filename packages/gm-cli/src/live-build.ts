import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { DesignDocSchema } from '@ogm/contracts';
import { sandboxPath } from './publish-sandbox.js';
import {
  assertForkBuildOutput,
  assertRegularBuildFiles,
  buildForkSnapshot,
  ensureForkDirectory,
  forkLockCommand,
  readGamePackage,
} from './fork-build.js';

/** Build into a private directory, then switch the live pointer after it succeeds. */
export async function buildLiveSnapshot(
  game: string,
  env: NodeJS.ProcessEnv,
  recipe: { packageManager: 'npm' } | null = null,
  standalone = false,
  notice?: (message: string) => void,
): Promise<string> {
  const live = join(game, '.gm', 'live');
  const versions = join(live, 'versions');
  const fork = recipe !== null || standalone;
  if (fork) ensureForkDirectory(game, versions);
  else mkdirSync(versions, { recursive: true });
  const lockPath = join(live, 'build.lock');
  const hostPath = fork ? sandboxPath([game], env.PATH ?? '/usr/bin:/bin') : undefined;
  const [lock, lockArgs] =
    hostPath === undefined
      ? ['flock', ['-n', lockPath, 'sh', '-c', 'printf locked; cat >/dev/null']]
      : forkLockCommand(lockPath, [game], hostPath);
  const child = spawn(lock, lockArgs, {
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(hostPath === undefined ? {} : { detached: true, env: { PATH: hostPath } }),
  });
  const done = new Promise<void>((resolve) => {
    child.once('close', () => resolve());
    child.once('error', () => resolve());
  });
  const locked = await new Promise<boolean>((resolve) => {
    child.stdout.once('data', () => resolve(true));
    child.once('close', () => resolve(false));
    child.once('error', () => resolve(false));
  });
  if (!locked) throw new Error('a live build is already running or its lock could not be acquired');
  const id = randomUUID();
  const target = join(versions, id);
  const pointer = join(live, `.current-${id}`);
  try {
    const previous = (() => {
      try {
        return readlinkSync(join(live, 'current'));
      } catch {
        return '';
      }
    })();
    for (const entry of readdirSync(versions, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[0-9a-f-]{36}$/u.test(entry.name) || previous === `versions/${entry.name}`)
        continue;
      const path = join(versions, entry.name);
      if (statSync(path).mtimeMs < Date.now() - 60 * 60 * 1000) rmSync(path, { recursive: true, force: true });
    }
    const childEnv: NodeJS.ProcessEnv = { ...env, NODE_ENV: 'production' };
    delete childEnv.OGM_INTERNAL_TOKEN;
    delete childEnv.OGM_HOOK_SECRET_FILE;
    const pkg = readGamePackage(game, fork);
    /* A game may declare a lighter `build:live` (no typecheck, no card art) for live generations. */
    const scriptName = !fork && pkg.scripts?.['build:live'] ? 'build:live' : 'build';
    const script = pkg.scripts?.[scriptName] ?? '';
    if (!script) throw new Error('the game has no build script');
    if (!recipe && script.includes('--outDir'))
      throw new Error('the build script must allow the live output directory');
    const extra = [
      '--outDir',
      target,
      ...(script.includes('--base') ? [] : ['--base=./']),
      ...(script.includes('--mode') ? [] : ['--mode=published']),
    ];
    if (fork) {
      const history = await buildForkSnapshot(game, childEnv, target, undefined, recipe?.packageManager ?? 'pnpm');
      if (history) notice?.(`previous generated assets kept at ${history}`);
    } else {
      const result = spawnSync('pnpm', ['run', scriptName, ...extra], { cwd: game, env: childEnv, encoding: 'utf8' });
      if (result.status !== 0)
        throw new Error(`build failed: ${result.stderr || result.stdout || result.error?.message || ''}`);
    }
    if (fork) assertForkBuildOutput(game, target);
    if (!existsSync(join(target, 'index.html'))) throw new Error('build did not write its live output directory');
    assertRegularBuildFiles(target, 'live builds');
    if (readFileSync(join(target, 'index.html'), 'utf8').includes('="/assets/'))
      throw new Error('live build loads assets from the origin root; set a relative base');
    try {
      const design = join(target, 'design', 'design.json');
      if (statSync(design).size > 4 * 1024 * 1024) throw new Error('design too large');
      DesignDocSchema.parse(JSON.parse(readFileSync(design, 'utf8')) as unknown);
    } catch {
      throw new Error('live build has a missing or invalid design');
    }
    symlinkSync(join('versions', id), pointer);
    renameSync(pointer, join(live, 'current'));
    if (/^versions\/[0-9a-f-]{36}$/u.test(previous)) {
      try {
        utimesSync(join(live, previous), new Date(), new Date());
      } catch {
        /* old build may have disappeared */
      }
    }
    return target;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(pointer, { force: true });
    child.stdin.end();
    await done;
  }
}
