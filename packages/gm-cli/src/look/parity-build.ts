import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { committedOverlayDirectory } from '../publish-overlay.js';
import { cleanHead } from './run-provenance.js';

function files(root: string, path = ''): [string, string][] {
  return readdirSync(join(root, path), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const name = join(path, entry.name);
      if (entry.isDirectory()) return files(root, name);
      if (!entry.isFile()) throw new Error('build contains a non-file entry');
      return [
        [
          name,
          createHash('sha256')
            .update(readFileSync(join(root, name)))
            .digest('hex'),
        ] as [string, string],
      ];
    });
}

export function rejectEscapingLinks(root: string, directory = root): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const target = realpathSync(path);
      if (target !== root && !target.startsWith(root + sep)) throw new Error('source symlink escapes the copy');
    }
    if (entry.isDirectory()) rejectEscapingLinks(root, path);
  }
}

/** pnpm prints its errors on stdout, so keep the tail of both streams, after a spawn or timeout code. */
export function commandOutput(error: unknown): string {
  const { code, stdout, stderr } = error as { code?: unknown; stdout?: string; stderr?: string };
  const text = [typeof code === 'string' ? code : '', stderr, stdout]
    .map((stream) => stream?.trim() ?? '')
    .filter(Boolean)
    .join('\n');
  return text.length > 4096 ? text.slice(-4096) : text;
}

const KEPT = 64 * 1024;
const KILL_GRACE_MS = 5000;

/**
 * Run a command without blocking the event loop, so a SIGTERM to the parity run reaches its handler while the build is
 * still going. `piped` hands stdout to the next command instead of collecting it. Rejects like execFileSync: a string
 * `code` for a spawn error or timeout, with the tail of stdout and stderr.
 */
function start(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    timeout: number;
    signal: AbortSignal;
    stdin?: ChildProcess['stdout'];
    piped?: boolean;
    env?: NodeJS.ProcessEnv;
  },
): { child: ChildProcess; done: Promise<string> } {
  /* Its own process group, so a stop reaches the build pnpm starts too, not only pnpm. */
  const child = spawn(command, args, {
    cwd: options.cwd,
    stdio: [options.stdin ?? 'ignore', 'pipe', 'pipe'],
    detached: true,
    env: options.env,
  });
  const streams = { stdout: '', stderr: '' };
  const keep = (name: 'stdout' | 'stderr') => (chunk: Buffer) => {
    streams[name] = (streams[name] + chunk.toString()).slice(-KEPT);
  };
  if (!options.piped) child.stdout?.on('data', keep('stdout'));
  child.stderr?.on('data', keep('stderr'));
  let failure: string | undefined;
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch {
      /* Already gone. */
    }
  };
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  /* A build that ignores SIGTERM would otherwise hold 'close', and with it the scratch cleanup, forever. */
  const stop = (reason: string) => {
    failure ??= reason;
    signalGroup('SIGTERM');
    killTimer ??= setTimeout(() => signalGroup('SIGKILL'), KILL_GRACE_MS);
  };
  const timer = setTimeout(() => stop('ETIMEDOUT'), options.timeout);
  const abort = () => stop('cancelled');
  if (options.signal.aborted) abort();
  else options.signal.addEventListener('abort', abort, { once: true });
  const done = new Promise<string>((resolve, reject) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      failure ??= error.code ?? error.message;
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      // A descendant may have detached its stdio and outlived the direct child after a failed or cancelled build.
      if (code !== 0 || failure) signalGroup('SIGKILL');
      clearTimeout(killTimer);
      options.signal.removeEventListener('abort', abort);
      if (code === 0 && !failure) resolve(streams.stdout);
      else
        reject(
          Object.assign(new Error(`${command} failed`), {
            code: failure ?? (signal ? `killed by ${signal}` : undefined),
            exitCode: code,
            ...streams,
          }),
        );
    });
  });
  return { child, done };
}

/** Run a command; see start(). */
function run(
  command: string,
  args: string[],
  cwd: string,
  timeout: number,
  signal: AbortSignal,
  env?: NodeJS.ProcessEnv,
): Promise<string> {
  return start(command, args, { cwd, timeout, signal, env }).done;
}

/** Run a bounded child with the same process-group cleanup used by game parity builds. */
export function runParityBuildCommand(
  command: string,
  args: string[],
  cwd: string,
  timeout: number,
  signal: AbortSignal,
  env?: NodeJS.ProcessEnv,
): Promise<string> {
  return run(command, args, cwd, timeout, signal, env);
}

/**
 * The tracked paths the game's build can read: the root's own files (package.json, the lockfile, the workspace and
 * tsconfig bases), the vendored core tarballs, the shared packages and the game itself. Other games and review media
 * are most of the tree's 4.7 GB and no game build reads them. A game at the root needs the whole tree.
 */
function sourcePaths(root: string, head: string, gamePath: string): string[] {
  if (!gamePath) return [];
  const top = execFileSync('git', ['ls-tree', '-z', head], { cwd: root, encoding: 'utf8', timeout: 60_000 })
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta, name] = line.split('\t') as [string, string];
      return { type: meta.split(' ')[1], name };
    });
  const shared = new Set(['vendor', 'packages']);
  return [
    ...top.filter(({ type, name }) => type === 'blob' || (type === 'tree' && shared.has(name))).map(({ name }) => name),
    gamePath,
  ];
}

/** Stream `git archive` straight into tar, so no archive file sits beside the extracted copy. */
export async function extract(
  root: string,
  head: string,
  paths: string[],
  source: string,
  signal: AbortSignal,
): Promise<void> {
  const archive = start('git', ['archive', '--format=tar', head, '--', ...paths], {
    cwd: root,
    timeout: 120_000,
    signal,
    piped: true,
  });
  const unpack = start('tar', ['-xf', '-', '-C', source], { timeout: 120_000, signal, stdin: archive.child.stdout });
  /* tar holds its own copy of the pipe; ours would keep git's 'close' from ever firing. */
  archive.child.stdout?.destroy();
  await Promise.all([archive.done, unpack.done]);
}

const OWNER = 'owner.pid';
const PREFIX = 'gm-parity-build-';
const ABANDONED_MS = 60 * 60 * 1000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Remove scratch dirs a SIGKILLed run left behind: older than an hour (every step's timeout together is under 25 min)
 * and owned by a pid that no longer exists. Dirs without an owner file predate this sweep; they're left alone.
 */
function sweepAbandoned(dir: string, prefix = PREFIX): void {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.startsWith(prefix));
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    try {
      if (Date.now() - statSync(path).mtimeMs < ABANDONED_MS) continue;
      const owner = Number(readFileSync(join(path, OWNER), 'utf8'));
      if (!Number.isInteger(owner) || owner <= 0 || alive(owner)) continue;
      rmSync(path, { recursive: true, force: true });
    } catch {
      /* No owner file, or another run swept it first. */
    }
  }
}

/** Allocate a scratch tree that a later run can reclaim after an uncatchable termination. */
export function createParityScratch(prefix: string): string {
  sweepAbandoned(tmpdir(), prefix);
  const scratch = mkdtempSync(join(tmpdir(), prefix));
  try {
    writeFileSync(join(scratch, OWNER), String(process.pid));
    return scratch;
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}

function fingerprintOf(entries: [string, string][]): string {
  if (!entries.length) throw new Error('empty build');
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

export function buildFingerprint(dist: string, omitRootEntry?: string): string {
  return fingerprintOf(files(dist).filter(([name]) => name !== omitRootEntry));
}

const LISTED = 10;

/**
 * Every file the isolated build wrote must be in the dist with the same bytes. Files only in the dist pass: they come
 * from the game's pre/post build scripts, whose inputs git doesn't hold, so a scratch copy of HEAD can't produce them.
 */
function differingPaths(built: string, dist: [string, string][]): string[] {
  const expected = files(built);
  if (!expected.length) throw new Error('empty build');
  const actual = new Map(dist);
  return expected.filter(([name, digest]) => actual.get(name) !== digest).map(([name]) => name);
}

/**
 * Rebuild at HEAD into scratch and require the supplied dist to hold every file it built, byte for byte. A SIGINT or
 * SIGTERM (workers run parity under `timeout`) stops the running step, removes the scratch copy and is then re-raised.
 */
export async function verifyLocalBuild(
  root: string,
  game: string,
  dist: string,
  head: string,
): Promise<{ fingerprint: string | null; error?: string }> {
  sweepAbandoned(tmpdir());
  const scratch = mkdtempSync(join(tmpdir(), PREFIX));
  const abort = new AbortController();
  let received: NodeJS.Signals | undefined;
  const stop = (signal: NodeJS.Signals) => {
    received ??= signal;
    abort.abort();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  let step = 'source archive';
  try {
    writeFileSync(join(scratch, OWNER), String(process.pid));
    if (cleanHead(root) !== head) return { fingerprint: null, error: 'source is not clean at HEAD' };
    const gamePath = relative(root, game);
    if (isAbsolute(gamePath) || gamePath === '..' || gamePath.startsWith(`..${sep}`))
      return { fingerprint: null, error: 'game is outside the source root' };
    const overlay =
      gamePath === '' || gamePath === 'ogm'
        ? committedOverlayDirectory(
            (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60_000 }),
            head,
            '',
          )
        : '';
    const packagePath = overlay || gamePath;
    const source = join(scratch, 'source'),
      output = join(scratch, 'output');
    mkdirSync(source);
    mkdirSync(output);
    await extract(root, head, sourcePaths(root, head, overlay ? '' : gamePath), source, abort.signal);
    step = 'source symlink check';
    rejectEscapingLinks(realpathSync(source));
    step = 'pnpm store lookup';
    /* Off the source's filesystem pnpm silently uses a per-disk store (/tmp/.pnpm-store), so pin the source's own. */
    const store = (await run('pnpm', ['store', 'path'], join(root, overlay), 60_000, abort.signal)).trim();
    step = 'offline dependency install';
    await run(
      'pnpm',
      [
        'install',
        '--frozen-lockfile',
        '--offline',
        '--ignore-scripts',
        '--store-dir',
        store,
        ...(overlay ? ['--ignore-workspace'] : []),
      ],
      join(source, overlay),
      600_000,
      abort.signal,
    );
    step = 'isolated game build';
    /* Pre/post scripts stage inputs git doesn't hold (Blobs' prebuild copies blob-store art and builds the asset
       library into public/, 400s+ on a loaded host), so HEAD can't reproduce them; the comparison skips their outputs. */
    await run(
      'pnpm',
      ['--config.enable-pre-post-scripts=false', 'run', 'build', '--outDir', output],
      join(source, packagePath),
      600_000,
      abort.signal,
    );
    if (cleanHead(root) !== head) return { fingerprint: null, error: 'source changed during rebuild' };
    step = 'build fingerprint';
    /* One read of the dist, so the returned fingerprint covers exactly the bytes that were compared. */
    const entries = files(dist),
      differing = differingPaths(output, entries),
      fingerprint = fingerprintOf(entries);
    if (!differing.length) return { fingerprint };
    const more = differing.length > LISTED ? ` (+${differing.length - LISTED} more)` : '';
    return {
      fingerprint: null,
      error: `dist differs from the isolated build: ${differing.slice(0, LISTED).join(', ')}${more}`,
    };
  } catch (error) {
    const detail = commandOutput(error);
    return { fingerprint: null, error: detail ? `${step} failed: ${detail}` : `${step} failed` };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    /* A signal that lands during the synchronous fingerprint is only dispatched on the next loop turn. */
    await new Promise((resolve) => setImmediate(resolve));
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    if (received) process.kill(process.pid, received);
  }
}
