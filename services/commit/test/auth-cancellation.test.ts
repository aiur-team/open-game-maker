import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { createGitHubApp } from '../src/auth/app.js';
import { withSafeGitHubRequests } from '../src/github-request.js';
import { RepoResolver } from '../src/repo-resolver.js';
import type { GitHubRequest } from '../src/types.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function privateKeyFile() {
  const directory = await mkdtemp(join(tmpdir(), 'ogm-auth-cancel-'));
  directories.push(directory);
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const file = join(directory, 'app.pem');
  await writeFile(file, privateKey, { mode: 0o600 });
  await chmod(file, 0o600);
  return file;
}

function pendingFetch(started: () => void): Promise<Response> {
  started();
  return new Promise<Response>(() => {});
}

it('passes the caller deadline to repository lookups', async () => {
  const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
    expect(init?.signal).toBeDefined();
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  });
  const resolver = new RepoResolver('http://127.0.0.1:4300', 'synthetic-token', fetcher);
  const controller = new AbortController();
  const result = resolver.resolve('game-1', controller.signal);
  controller.abort(new Error('cancelled'));
  await expect(result).rejects.toThrow('cancelled');
});

it.each(['installation lookup', 'token mint'] as const)('cancels a stalled %s', async (stage) => {
  let start!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (stage === 'token mint' && url.pathname === '/app/installations') {
      return Response.json([{ id: 987, account: { login: 'alice', type: 'User' } }]);
    }
    start();
    return new Promise<Response>((_, reject) => {
      if (init?.signal?.aborted) return reject(init.signal.reason);
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  };
  const app = await createGitHubApp({ appId: '123', privateKeyPath: await privateKeyFile(), fetch: fetcher });
  const controller = new AbortController();
  const result = app.forOwner('alice', controller.signal);
  await started;
  controller.abort(new Error('cancelled'));
  await expect(result).rejects.toThrow('cancelled');
});

it('does not cancel a shared token mint when one caller stops waiting', async () => {
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.pathname === '/app/installations') {
      return Response.json([{ id: 654321, account: { login: 'alice', type: 'User' } }]);
    }
    start();
    return new Promise<Response>((resolve, reject) => {
      finish = () => resolve(Response.json({ token: 'installation-token', expires_at: '2099-01-01T00:00:00Z' }));
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  };
  const app = await createGitHubApp({ appId: '123', privateKeyPath: await privateKeyFile(), fetch: fetcher });
  const controller = new AbortController();
  const cancelled = app.forOwner('alice', controller.signal);
  await started;
  const other = app.forOwner('alice');
  await new Promise<void>((resolve) => setImmediate(resolve));
  controller.abort(new Error('cancelled'));
  await expect(cancelled).rejects.toThrow('cancelled');
  finish();
  await expect(other).resolves.toMatchObject({ accountType: 'User' });
});

it('stops waiting for a GitHub retry when its caller aborts', async () => {
  const controller = new AbortController();
  const request = vi.fn<GitHubRequest>().mockRejectedValue(Object.assign(new Error('down'), { status: 500 }));
  let start!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const safe = withSafeGitHubRequests(request, () => pendingFetch(start).then(() => undefined));
  const result = safe('GET /app', { request: { signal: controller.signal } });
  await started;
  controller.abort(new Error('cancelled'));
  await expect(result).rejects.toThrow('cancelled');
  expect(request).toHaveBeenCalledOnce();
});
