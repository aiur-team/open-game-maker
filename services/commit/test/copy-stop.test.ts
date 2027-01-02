import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { CopyTooLargeError, upstreamCopier } from '../src/copy-history.js';

const disk = vi.hoisted(() => ({ refuses: false }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const rm: typeof real.rm = async (...args) => {
    if (disk.refuses) throw new Error('EBUSY');
    await real.rm(...args);
  };
  return { ...real, rm };
});

const cleanUp: (() => void)[] = [];
afterEach(() => {
  disk.refuses = false;
  for (const clean of cleanUp.splice(0)) clean();
});

/** An original whose server takes the connection and never answers, so git and its helpers wait for it. */
async function silentOriginal() {
  const root = mkdtempSync(join(tmpdir(), 'copy-stop-'));
  const server = createServer(() => {}).listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanUp.push(() => {
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/original.git`;
  const directory = join(root, 'copy');
  const log = vi.fn();
  const copy = (limits: { maxBytes?: number; timeoutMs?: number }) => {
    execFileSync('mkdir', ['-p', directory]);
    const access = { token: async () => 'secret-token', url: () => url, temporary: () => directory };
    const from = { owner: 'someone', name: 'original', sha: 'a'.repeat(40) };
    return upstreamCopier({ ...access, log, ...limits })(from, { owner: 'studio', name: 'fork' });
  };
  const running = () =>
    execFileSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.includes(url));
  return { copy, running, directory, log };
}

it.each([
  ['at the size limit', { maxBytes: 1 }, CopyTooLargeError],
  ['when it takes too long', { timeoutMs: 700 }, /git fetch failed: it took too long/u],
])('ends every process of a copy that is stopped %s', async (_when, limits, error) => {
  const { copy, running, directory } = await silentOriginal();
  const stopped = expect(copy(limits)).rejects.toThrow(error);
  await vi.waitFor(() => expect(running().length).toBeGreaterThan(1), { interval: 20 });
  await stopped;
  expect(running()).toEqual([]);
  expect(existsSync(directory)).toBe(false);
});

it('still says that the original is too large when its folder cannot be removed', async () => {
  const { copy, directory, log } = await silentOriginal();
  disk.refuses = true;
  await expect(copy({ maxBytes: 1 })).rejects.toThrow(CopyTooLargeError);
  expect(log).toHaveBeenCalledWith({ event: 'import-folder-left', directory, error: 'EBUSY' });
});
