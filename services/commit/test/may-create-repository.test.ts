import { expect, it } from 'vitest';

import { installationLookups } from '../src/auth/installation-lookup.js';
import type { OwnRepositories } from '../src/ops/context.js';
import { createCommitApp } from '../src/server.js';
import type { GitHubRequest } from '../src/types.js';
import { contextWith, fakeRequest } from './helpers.js';

const serviceToken = 't'.repeat(32);
type Account = { type: 'Organization' | 'User'; permissions?: Record<string, string>; asUser?: string; own?: boolean };

async function ask({ type, permissions = {}, asUser, own = true }: Account, token = serviceToken) {
  const { repos, ...operations } = contextWith(fakeRequest(() => ({})).request);
  const installations: GitHubRequest = async <T>() => ({
    data: [{ id: 1, account: { login: 'Studio', type }, permissions }] as T,
  });
  const request: GitHubRequest = async <T>() => ({ data: { login: asUser } as T });
  const app = createCommitApp({
    serviceToken,
    operations: {
      ...operations,
      app: {
        ...operations.app,
        forOwner: async () => ({ accountType: type, request }),
        administers: installationLookups(installations).administers,
      },
      ...(own ? { ownRepositories: { ...(asUser ? { asUser: request } : {}) } as OwnRepositories } : {}),
    },
    repos,
    audit: { async append() {} },
    remoteAddress: () => '127.0.0.1',
  });
  const response = await app.request('/internal/repositories/studio/create', {
    headers: { authorization: `Bearer ${token}` },
  });
  return { status: response.status, body: await response.json() };
}

it('says whether a copy can get a repository of its own (#5161)', async () => {
  const allowed = { status: 200, body: { allowed: true } };
  const not = { status: 200, body: { allowed: false } };
  expect(await ask({ type: 'Organization', permissions: { administration: 'write' } })).toEqual(allowed);
  expect(await ask({ type: 'Organization', permissions: { administration: 'read' } })).toEqual(not);
  expect(await ask({ type: 'Organization' })).toEqual(not);
  expect(await ask({ type: 'User', asUser: 'studio' })).toEqual(allowed);
  expect(await ask({ type: 'User', asUser: 'somebody-else' })).toEqual(not);
  expect(await ask({ type: 'User' })).toEqual(not);
  expect(await ask({ type: 'Organization', permissions: { administration: 'write' }, own: false })).toEqual(not);
});

it('tells only the API', async () => {
  expect(await ask({ type: 'User', asUser: 'studio' }, 'x'.repeat(32))).toMatchObject({ status: 401 });
});
