import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createGitHubApp } from '../src/auth/app.js';
import { createCommitApp } from '../src/server.js';
import { contextWith, fakeRequest } from './helpers.js';

const serviceToken = 't'.repeat(32);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function privateKeyFile(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ogm-app-installations-'));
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('GitHub App on one repository', () => {
  const ask = async (status: number, token = serviceToken) => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      seen.push(`${url.pathname} ${new Headers(init?.headers).get('authorization')?.split(' ')[0]}`);
      return json(status === 200 ? { id: 42 } : { message: 'Not Found' }, status);
    };
    const github = await createGitHubApp({ appId: '123', privateKeyPath: await privateKeyFile(), fetch: fetchImpl });
    const { repos, ...operations } = contextWith(fakeRequest(() => ({})).request);
    const response = await createCommitApp({
      serviceToken,
      operations,
      repos,
      audit: { async append() {} },
      installations: github,
      remoteAddress: () => '127.0.0.1',
    }).request('/internal/repositories/studio/own-game/installation', {
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: await response.json(), seen };
  };

  it('says whether the App is installed on it, asked with App credentials (#4569)', async () => {
    const seen = ['/repos/studio/own-game/installation bearer'];
    expect(await ask(200)).toEqual({ status: 200, body: { installed: true }, seen });
    expect(await ask(404)).toEqual({ status: 200, body: { installed: false }, seen });
  });

  it('never takes a refusal of the App itself for a missing installation', async () => {
    expect(await ask(401)).toMatchObject({ status: 502, body: { error: 'installation lookup failed' } });
    expect(await ask(200, 'x'.repeat(32))).toMatchObject({ status: 401, seen: [] });
  });
});
