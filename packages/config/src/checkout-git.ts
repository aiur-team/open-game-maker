import { execFile, execFileSync, spawnSync, type ExecFileOptions } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/*
 * A checkout can be one that an agent writes to, its `.git` included, so its settings are data and never ours to follow.
 * Every git command that the studio runs in such a checkout goes through this file:
 * - the `read…` functions take only commands that read objects, refs and the index;
 * - what looks at files, writes them or uses the network runs from a repository of our own beside the checkout's
 *   objects, so only the host's settings count.
 * https://git-scm.com/docs/git#_security
 *
 * Host scripts import this source file as it is: it may import nothing but Node's own modules.
 */
type ReadCommand =
  | 'cat-file'
  | 'for-each-ref'
  | 'log'
  | 'ls-files'
  | 'ls-tree'
  | 'merge-base'
  | 'rev-list'
  | 'rev-parse'
  | 'show'
  | 'symbolic-ref';
export type ReadArgs =
  | [ReadCommand, ...string[]]
  | ['branch', '--show-current']
  | ['bundle', 'create', ...string[]]
  | ['diff', '--cached', ...string[]]
  | ['hash-object', '--no-filters', ...string[]]
  | ['remote', 'get-url', string]
  | ['stash' | 'worktree', 'list', ...string[]];
type Options = Pick<ExecFileOptions, 'timeout' | 'maxBuffer'>;
type SyncOptions = Options & { input?: string };
export type GitResult = { ok: boolean; out: Buffer; err: string };

const SETTINGS = [
  'core.fsmonitor=false',
  'core.hooksPath=/dev/null',
  'core.quotePath=false',
  'log.showSignature=false',
];
/** A changed submodule or a changed file must not start the programs that show it. */
const PLAIN = ['--no-ext-diff', '--no-textconv', '--submodule=short'];
const SHOWS = new Set(['diff', 'log', 'show']);
const MAX_LIST_BYTES = 1024 * 1024;

const exec = promisify(execFile);

function environment(more: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    ...more,
  };
}

/** The transports that our own commands may use. The host may name others. */
const transports = () => ({ GIT_ALLOW_PROTOCOL: process.env.GIT_ALLOW_PROTOCOL ?? 'https:ssh' });

function readCommand(root: string, [command, ...rest]: ReadArgs) {
  const settings = SETTINGS.flatMap((setting) => ['-c', setting]);
  return {
    args: ['-C', root, ...settings, command, ...(SHOWS.has(command) ? PLAIN : []), ...rest],
    env: environment({ GIT_ALLOW_PROTOCOL: '' }),
  };
}

export async function readGit(root: string, args: ReadArgs, options: Options): Promise<{ stdout: string }> {
  const { args: all, env } = readCommand(root, args);
  return exec('git', all, { ...options, env, encoding: 'utf8' });
}

export async function readGitBytes(root: string, args: ReadArgs, options: Options): Promise<{ stdout: Buffer }> {
  const { args: all, env } = readCommand(root, args);
  return exec('git', all, { ...options, env, encoding: 'buffer' });
}

export function readGitSync(root: string, args: ReadArgs, options: Options): string {
  const { args: all, env } = readCommand(root, args);
  return execFileSync('git', all, { ...options, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function result(args: string[], env: NodeJS.ProcessEnv, options: SyncOptions): GitResult {
  const r = spawnSync('git', args, { ...options, env });
  const err = (r.stderr?.toString() || r.error?.message || '').trim();
  return { ok: r.status === 0, out: r.stdout ?? Buffer.alloc(0), err };
}

/** Like `readGitSync`, but a command that fails is an answer and not an error. */
export function tryReadGit(root: string, args: ReadArgs, options: SyncOptions): GitResult {
  const { args: all, env } = readCommand(root, args);
  return result(all, env, options);
}

/** Whether the file in the checkout is, byte for byte, the one of its HEAD. Neither having it counts as the same. */
export async function sameAsHead(root: string, path: string, options: Options): Promise<boolean> {
  const entry = (await readGit(root, ['ls-tree', 'HEAD', '--', path], options)).stdout;
  const committed = /^\d+ blob ([a-f0-9]+)\t/u.exec(entry)?.[1];
  const file = stat(join(root, path));
  if (!file) return entry === '';
  if (!file.isFile() || !committed) return false;
  return (await readGit(root, ['hash-object', '--no-filters', '--', path], options)).stdout.trim() === committed;
}

function stat(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw error;
  }
}

const PLACES: ReadArgs = ['rev-parse', '--path-format=absolute'];
for (const name of ['objects', 'index', 'shallow', 'info/exclude']) PLACES.push('--git-path', name);

type Own = { directory: string; git: string[]; env: NodeJS.ProcessEnv };

/**
 * An empty repository of our own. With the checkout's `places` it has its objects and its lists of ignored files and of
 * where the history was cut. It is never in the temporary folder, where agents write too.
 */
function ownRepository(places = '', known: string[] = [], head = ''): Own {
  const [objects, index, shallow, exclude] = places.trim().split('\n');
  const parent = join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'ogm/git');
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const directory = mkdtempSync(join(parent, 'own-'));
  for (const name of ['objects', 'refs', 'info']) mkdirSync(join(directory, name));
  writeFileSync(join(directory, 'config'), '[core]\n\trepositoryFormatVersion = 0\n\tbare = false\n');
  writeFileSync(join(directory, 'HEAD'), `${head || 'ref: refs/heads/none'}\n`);
  writeFileSync(join(directory, 'packed-refs'), known.map((sha, n) => `${sha} refs/known/${n}\n`).join(''));
  for (const [from, to] of [
    [shallow, 'shallow'],
    [exclude, 'info/exclude'],
  ] as const) {
    const file = from ? stat(from) : undefined;
    if (file?.isFile() && file.size <= MAX_LIST_BYTES) copyFileSync(from!, join(directory, to));
  }
  const env = environment({
    ...transports(),
    GIT_DIR: directory,
    ...(objects ? { GIT_OBJECT_DIRECTORY: objects, GIT_INDEX_FILE: index! } : {}),
  });
  return { directory, git: ['-C', directory, '-c', 'core.quotePath=false'], env };
}

const remove = ({ directory }: Own) => rmSync(directory, { recursive: true, force: true });

/** Brings the commits of a branch of `origin`, or of all with `*`, into the checkout. Gives them; moves no ref there. */
export async function fetchOrigin(root: string, branch: string, options: Options): Promise<string[]> {
  const read = async (...args: ReadArgs) => (await readGit(root, args, options)).stdout.trim();
  const url = await read('remote', 'get-url', 'origin');
  const places = await read(...PLACES);
  // What the checkout has already, so that only the rest is sent.
  const known = [
    await read('rev-parse', '--verify', '--quiet', 'HEAD^{commit}').catch(() => ''),
    ...(await read('for-each-ref', '--format=%(objectname)', 'refs/remotes')).split('\n'),
  ].filter(Boolean);
  const own = ownRepository(places, [...new Set(known)]);
  try {
    const git = (...args: string[]) =>
      exec('git', [...own.git, ...args], { ...options, env: own.env, encoding: 'utf8' });
    await git(
      ...['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance'],
      ...['--', url, `+refs/heads/${branch}:refs/fetched/${branch}`],
    );
    const fetched = await git('for-each-ref', '--format=%(objectname)', 'refs/fetched');
    return fetched.stdout.trim().split('\n').filter(Boolean);
  } finally {
    remove(own);
  }
}

/** What `git ls-remote` says of a url, asked from nowhere in particular. */
export function listRemote(url: string, options: SyncOptions & { folders?: boolean }): GitResult {
  const { folders, ...rest } = options;
  const own = ownRepository();
  try {
    const env = folders ? { ...own.env, GIT_ALLOW_PROTOCOL: 'file' } : own.env;
    return result([...own.git, 'ls-remote', '--', url], env, rest);
  } finally {
    remove(own);
  }
}

/** Runs a command on the files of the checkout, whose top folder `root` is. */
function onFiles(root: string, args: string[], options: SyncOptions): GitResult {
  const places = tryReadGit(root, PLACES, options);
  if (!places.ok) return places;
  const head = tryReadGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], options);
  const own = ownRepository(places.out.toString(), [], head.ok ? head.out.toString().trim() : '');
  try {
    return result(
      ['-C', root, ...own.git.slice(2), ...args],
      { ...own.env, GIT_WORK_TREE: realpathSync(root) },
      options,
    );
  } finally {
    remove(own);
  }
}

/**
 * `git status`. Another git would have to look at the files of a submodule with the settings of that one, so a checkout
 * that has one filled gets no answer.
 */
export function fileStatus(root: string, args: string[], options: SyncOptions): GitResult {
  const index = tryReadGit(root, ['ls-files', '--stage', '-z'], options);
  if (!index.ok) return index;
  for (const entry of index.out.toString().split('\0')) {
    const path = /^160000 [^\t]*\t([^]*)$/u.exec(entry)?.[1];
    if (path !== undefined && stat(join(root, path, '.git')))
      return { ok: false, out: Buffer.alloc(0), err: `${path} is a submodule` };
  }
  return onFiles(root, ['status', '--ignore-submodules=dirty', ...args], options);
}

/** Puts the files of a commit in a clean checkout and moves its branch there. */
export function checkOutCommit(root: string, sha: string, options: SyncOptions): void {
  const files = onFiles(root, ['checkout', '--quiet', '--no-recurse-submodules', '--detach', sha], options);
  if (!files.ok) throw new Error(`git checkout: ${files.err}`);
  const { args, env } = readCommand(root, ['rev-parse', '--git-dir']);
  const at = args.slice(0, args.indexOf('rev-parse'));
  const moved = result(
    [...at, '-c', 'hook.reference-transaction.enabled=false', 'update-ref', 'HEAD', sha],
    env,
    options,
  );
  if (!moved.ok) throw new Error(`git update-ref: ${moved.err}`);
}

/** Takes a worktree away. Without `force` only one that holds nothing but what is committed. */
export function removeWorktree(main: string, worktree: string, force: boolean, options: SyncOptions): GitResult {
  if (!force) {
    const status = fileStatus(worktree, ['--porcelain', '--untracked-files=normal'], options);
    if (!status.ok) return status;
    if (status.out.length) return { ok: false, out: status.out, err: `${worktree} holds changed or new files` };
  }
  // Without `--force` git looks for changes itself, the way the checkout tells it to.
  const { args, env } = readCommand(main, ['worktree', 'list']);
  return result([...args.slice(0, -1), 'remove', '--force', worktree], env, options);
}
