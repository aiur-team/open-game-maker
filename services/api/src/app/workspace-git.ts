import { execFile, execFileSync, type ExecFileOptions } from 'node:child_process';
import { copyFile, lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/*
 * A game's checkout can be one that an agent writes to, its `.git` included, so its settings are data and never ours to
 * follow. Every git command of the API in a checkout goes through this file:
 * - `readGit` takes only commands that read objects and refs;
 * - `sameAsHead` takes the place of `git status`, which follows the filters the checkout names;
 * - `fetchOrigin` fetches from an empty repository of our own, so only the host's settings count.
 * https://git-scm.com/docs/git#_security
 */
type ReadCommand =
  'cat-file' | 'for-each-ref' | 'log' | 'ls-tree' | 'merge-base' | 'rev-parse' | 'show' | 'symbolic-ref';
type ReadArgs =
  [ReadCommand, ...string[]] | ['remote', 'get-url', string] | ['hash-object', '--no-filters', ...string[]];
type Options = Pick<ExecFileOptions, 'timeout' | 'maxBuffer'>;

const SETTINGS = ['core.fsmonitor=false', 'core.hooksPath=/dev/null', 'log.showSignature=false'];
const MAX_SHALLOW_BYTES = 1024 * 1024;

function environment(more: Record<string, string>): NodeJS.ProcessEnv {
  return {
    // eslint-disable-next-line no-restricted-properties -- git needs the host's PATH, HOME and proxy; no value is read here
    ...process.env,
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    ...more,
  };
}

function readCommand(root: string, [command, ...rest]: ReadArgs) {
  const plain = command === 'show' || command === 'log' ? ['--no-ext-diff', '--no-textconv'] : [];
  return {
    args: ['-C', root, ...SETTINGS.flatMap((setting) => ['-c', setting]), command, ...plain, ...rest],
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

/** Whether the file in the checkout is, byte for byte, the one of its HEAD. Neither having it counts as the same. */
export async function sameAsHead(root: string, path: string, options: Options): Promise<boolean> {
  const entry = (await readGit(root, ['ls-tree', 'HEAD', '--', path], options)).stdout;
  const committed = /^\d+ blob ([a-f0-9]+)\t/u.exec(entry)?.[1];
  const file = await lstat(join(root, path)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
    throw error;
  });
  if (!file) return entry === '';
  if (!file.isFile() || !committed) return false;
  return (await readGit(root, ['hash-object', '--no-filters', '--', path], options)).stdout.trim() === committed;
}

/** Brings the commits of a branch of `origin`, or of all with `*`, into the checkout. Gives them; moves no ref there. */
export async function fetchOrigin(root: string, branch: string, options: Options): Promise<string[]> {
  const read = async (...args: ReadArgs) => (await readGit(root, args, options)).stdout.trim();
  const url = await read('remote', 'get-url', 'origin');
  const at = (name: string) => read('rev-parse', '--path-format=absolute', '--git-path', name);
  const [objects, shallow] = [await at('objects'), await at('shallow')];
  const known = [
    await read('rev-parse', '--verify', '--quiet', 'HEAD^{commit}').catch(() => ''),
    ...(await read('for-each-ref', '--format=%(objectname)', 'refs/remotes')).split('\n'),
  ].filter(Boolean);
  const own = await mkdtemp(join(tmpdir(), 'ogm-fetch-'));
  try {
    const env = environment({
      GIT_OBJECT_DIRECTORY: objects,
      // eslint-disable-next-line no-restricted-properties -- the host may narrow or widen git's own list
      GIT_ALLOW_PROTOCOL: process.env.GIT_ALLOW_PROTOCOL ?? 'https:ssh',
    });
    const git = (...args: string[]) => exec('git', ['-C', own, ...args], { ...options, env, encoding: 'utf8' });
    await git('init', '--quiet', '--bare', '--template=');
    // What the checkout has already, so that only the rest is sent.
    await writeFile(join(own, 'packed-refs'), [...new Set(known)].map((sha, n) => `${sha} refs/known/${n}\n`).join(''));
    const cut = await lstat(shallow).catch(() => undefined);
    if (cut?.isFile() && cut.size <= MAX_SHALLOW_BYTES) await copyFile(shallow, join(own, 'shallow'));
    await git(
      ...['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance'],
      ...['--', url, `+refs/heads/${branch}:refs/fetched/${branch}`],
    );
    return (await git('for-each-ref', '--format=%(objectname)', 'refs/fetched')).stdout
      .trim()
      .split('\n')
      .filter(Boolean);
  } finally {
    await rm(own, { recursive: true, force: true });
  }
}
