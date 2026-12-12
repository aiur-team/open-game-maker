import { closeSync, openSync } from 'node:fs';
import { mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { assertDaemonIsolation, openDaemonSocket, readDaemonOutput } from '../../src/qa/daemon-boundary.js';

describe.skipIf(process.platform !== 'linux')('QA sandbox output boundary', () => {
  it('fails closed when the host filesystem, network or IPC is visible', () => {
    const safe = { hostFileHidden: true, hostNetworkBlocked: true, ipc: 'ipc:[sandbox]' };
    expect(() => assertDaemonIsolation(safe, 'ipc:[host]')).not.toThrow();
    expect(() => assertDaemonIsolation({ ...safe, hostFileHidden: false }, 'ipc:[host]')).toThrow();
    expect(() => assertDaemonIsolation({ ...safe, hostNetworkBlocked: false }, 'ipc:[host]')).toThrow();
    expect(() => assertDaemonIsolation({ ...safe, ipc: 'ipc:[host]' }, 'ipc:[host]')).toThrow();
    expect(() => assertDaemonIsolation(safe, '')).toThrow();
  });
  it('rejects symlinks and oversized files from the sandbox', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ogm-qa-boundary-'));
    try {
      const target = join(dir, 'host');
      const output = join(dir, 'output');
      await writeFile(target, 'private');
      await symlink(target, output);
      await expect(readDaemonOutput(output)).rejects.toThrow();
      await unlink(output);
      await writeFile(output, Buffer.alloc(2_000_001));
      await expect(readDaemonOutput(output)).rejects.toThrow('qa_daemon_output_invalid');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('pins the socket inode and rejects a replacement symlink', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ogm-qa-socket-'));
    const path = join(dir, 'daemon.sock');
    // Bind through the directory descriptor so long TMPDIR values do not exceed sun_path.
    const directoryFd = openSync(dir, 'r');
    const bindPath = `/proc/self/fd/${directoryFd}/daemon.sock`;
    const server = createServer((socket) => socket.end('original'));
    let fd: number | undefined;
    try {
      await new Promise<void>((resolve) => server.listen(bindPath, resolve));
      fd = openDaemonSocket(path);
      await unlink(path);
      await symlink('/does-not-exist', path);
      expect(() => openDaemonSocket(path)).toThrow('qa_daemon_socket_invalid');
      const result = await new Promise<string>((resolve, reject) => {
        const connection = createConnection(`/proc/self/fd/${fd}`);
        let value = '';
        connection.on('data', (chunk: Buffer) => {
          value += chunk.toString();
        });
        connection.on('error', reject);
        connection.on('end', () => resolve(value));
      });
      expect(result).toBe('original');
    } finally {
      if (fd !== undefined) closeSync(fd);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      closeSync(directoryFd);
      await rm(dir, { recursive: true, force: true });
    }
  });
});
