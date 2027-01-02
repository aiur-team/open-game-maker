import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createGitHubApp } from '../src/auth/app.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function privateKeyFile(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ogm-app-auth-'));
  temporaryDirectories.push(directory);
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const file = path.join(directory, 'app.pem');
  await writeFile(file, privateKey, { mode: 0o600 });
  await chmod(file, 0o600);
  return file;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** GitHub answers for the repositories each token was minted with. */
async function appWith(repositories: string[]) {
  const state = {
    now: Date.parse('2026-12-22T00:00:00.000Z'),
    mints: 0,
    requests: [] as string[],
    mintFails: false,
  };
  const reach = new Map<string, string[]>();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = init?.method ?? 'GET';
    if (url.pathname === '/orgs/alice/repos')
      return new Headers(init?.headers).get('authorization')!.endsWith('token-1')
        ? json({ message: 'Resource not accessible by integration' }, 403)
        : json({ name: 'made' }, 201);
    if (url.pathname === '/app/installations') return json([{ id: 1, account: { login: 'alice', type: 'User' } }]);
    if (url.pathname === '/app/installations/1/access_tokens') {
      if (state.mintFails) return json({ message: 'down' }, 500);
      const token = `token-${(state.mints += 1)}`;
      reach.set(token, [...repositories]);
      const expires_at = new Date(state.now + 3600_000).toISOString();
      return json({ token, expires_at, permissions: {}, repository_selection: 'selected' }, 201);
    }
    const token = new Headers(init?.headers).get('authorization')!.split(' ')[1]!;
    state.requests.push(`${method} ${url.pathname} ${token}`);
    const [, , , name, ...rest] = url.pathname.split('/');
    if (name === 'public' && method === 'GET') return json({ name });
    if (!reach.get(token)!.includes(name!))
      return name === 'public'
        ? json({ message: 'Resource not accessible by integration' }, 403)
        : json({ message: 'Not Found' }, 404);
    return rest[0] === 'contents' ? json({ message: 'Not Found' }, 404) : json({ name }, method === 'POST' ? 201 : 200);
  };
  const app = await createGitHubApp({
    appId: '123',
    privateKeyPath: await privateKeyFile(),
    fetch: fetchImpl,
    now: () => state.now,
  });
  return { app, state };
}

describe('a repository the owner added after the token was minted (#3876)', () => {
  const read = 'GET /repos/{owner}/{repo}';

  it('is reached at once, also by a write and by later callers', async () => {
    const repositories = ['old'];
    const { app, state } = await appWith(repositories);
    const { request } = await app.forOwner('alice');
    await request(read, { owner: 'alice', repo: 'old' });
    repositories.push('new', 'public');
    state.now += 60_000;

    await expect(
      request('POST /repos/{owner}/{repo}/issues', { owner: 'alice', repo: 'new', title: 'x' }),
    ).resolves.toMatchObject({ data: { name: 'new' } });
    expect(state.mints).toBe(2);
    await (await app.forOwner('alice')).request(read, { owner: 'alice', repo: 'new' });
    await request(read, { owner: 'alice', repo: 'old' });
    expect(state.mints).toBe(2);
    expect(state.requests.slice(-2).every((line) => line.endsWith('token-2'))).toBe(true);
  });

  it('can be written to when it is public, which GitHub refuses with another answer', async () => {
    const repositories = ['old'];
    const { app, state } = await appWith(repositories);
    const { request } = await app.forOwner('alice');
    const target = { owner: 'alice', repo: 'public' };
    await request(read, target);
    repositories.push('public');
    state.now += 60_000;
    await expect(request('POST /repos/{owner}/{repo}/issues', target)).resolves.toMatchObject({ status: 201 });
    expect(state.mints).toBe(2);
  });

  it('costs no new token for a missing file, nor one per request for a repository that stays away', async () => {
    const { app, state } = await appWith(['old']);
    const { request } = await app.forOwner('alice');
    const file = 'GET /repos/{owner}/{repo}/contents/{path}';
    await request(read, { owner: 'alice', repo: 'old' });
    state.now += 60_000;
    await expect(request(file, { owner: 'alice', repo: 'old', path: 'a' })).rejects.toMatchObject({ status: 404 });
    expect(state.mints).toBe(1);

    const gone = { owner: 'alice', repo: 'gone' };
    await expect(request(read, gone)).rejects.toMatchObject({ status: 404 });
    await expect(request(read, gone)).rejects.toMatchObject({ status: 404 });
    await expect(request(read, gone)).rejects.toMatchObject({ status: 404 });
    expect(state.mints).toBe(2);
  });

  it('still reports the missing repository when no new token can be had', async () => {
    const { app, state } = await appWith(['old']);
    const { request } = await app.forOwner('alice');
    state.now += 60_000;
    state.mintFails = true;
    await expect(request(read, { owner: 'alice', repo: 'new' })).rejects.toMatchObject({ status: 404 });
  });
});

it('is made with a right the owner gave the App after the token was minted (#5161)', async () => {
  const { app, state } = await appWith([]);
  const { request } = await app.forOwner('alice');
  const create = () => request('POST /orgs/{org}/repos', { org: 'alice', name: 'made' });
  await expect(create()).rejects.toMatchObject({ status: 403 });
  state.now += 60_000;
  await expect(create()).resolves.toMatchObject({ data: { name: 'made' } });
  expect(state.mints).toBe(2);
});
