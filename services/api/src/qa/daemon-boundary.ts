import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { open } from 'node:fs/promises';

export function assertDaemonIsolation(
  result: { hostFileHidden?: boolean; hostNetworkBlocked?: boolean; ipc?: string },
  hostIpc: string,
): void {
  if (!result.hostFileHidden || !result.hostNetworkBlocked || !result.ipc || !hostIpc || result.ipc === hostIpc)
    throw new Error('qa_daemon_isolation_failed');
}

// Output has its own host parent and bind mount: the sandbox can replace entries, but not that parent directory.
// Never follow a child-created symlink or read an unbounded stream from the sandbox.
export async function readDaemonOutput(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 2_000_000) throw new Error('qa_daemon_output_invalid');
    const data = Buffer.alloc(2_000_001);
    const { bytesRead } = await file.read(data, 0, data.length, 0);
    if (bytesRead > 2_000_000) throw new Error('qa_daemon_output_invalid');
    return data.toString('utf8', 0, bytesRead);
  } finally {
    await file.close();
  }
}

// Linux O_PATH pins the actual socket inode; /proc/self/fd/<fd> stays pinned even if the sandbox replaces its name.
export function openDaemonSocket(path: string): number {
  const fd = openSync(path, 0o10000000 | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isSocket()) throw new Error('qa_daemon_socket_invalid');
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
