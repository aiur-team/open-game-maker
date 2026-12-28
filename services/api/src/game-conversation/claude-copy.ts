import { execFile } from 'node:child_process';
import { access, chmod, constants, copyFile, mkdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAX_AGE_MS = 30 * 86_400_000;

/** Where a CLI on this host sits: beside the node binary (nvm) or in the system paths. */
export const cliPath = () => [dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'].join(delimiter);

async function installed(path: string): Promise<string> {
  for (const dir of path.split(delimiter)) {
    const file = join(dir, 'claude');
    if (
      await access(file, constants.X_OK).then(
        () => true,
        () => false,
      )
    )
      return realpath(file);
  }
  throw new Error('claude_not_installed');
}

/**
 * The chats' own copy of the Claude CLI. Each open Claude session on the host updates the shared one by itself, also to
 * the version it has already, and for some seconds it is gone or half written: a message then went to the slower backend.
 * A copy stays for 30 days, so that a new version comes in rarely and never in the middle of a message. Where no copy
 * can be made, such as from a CLI of several files, the shared one answers.
 */
export function ownClaude({ home = homedir(), path = cliPath() } = {}): () => Promise<string> {
  const dir = join(home, '.local/state/ogm/conversation-claude');
  const own = join(dir, 'claude');
  let ready: string | undefined;
  let making: Promise<string> | undefined;

  async function renew(): Promise<void> {
    const next = `${own}.${process.pid}`;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await copyFile(await installed(path), next, constants.COPYFILE_FICLONE);
      await chmod(next, 0o700);
      await run(next, ['--version'], { timeout: 20_000, env: { HOME: home, PATH: path, DISABLE_AUTOUPDATER: '1' } });
      await rename(next, own);
    } finally {
      await rm(next, { force: true });
    }
  }
  async function find(): Promise<string> {
    const age = await stat(own).then(
      ({ mtimeMs }) => Date.now() - mtimeMs,
      () => Infinity,
    );
    if (age > MAX_AGE_MS)
      try {
        await renew();
      } catch {
        // The next message tries again, unless there is an older copy.
        if (age === Infinity) return 'claude';
      }
    return (ready = own);
  }
  return async () => ready ?? (making ??= find().finally(() => (making = undefined)));
}
