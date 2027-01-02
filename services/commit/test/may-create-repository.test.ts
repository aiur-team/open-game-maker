import { expect, it } from 'vitest';

import { installationLookups } from '../src/auth/installation-lookup.js';
import { GitHubRequestError } from '../src/github-request.js';
import type { OwnRepositories } from '../src/ops/context.js';
import { mayCreateRepository } from '../src/ops/create-game-repository.js';
import { createCommitApp } from '../src/server.js';
import type { GitHubRequest } from '../src/types.js';
import { contextWith } from './helpers.js';

const serviceToken = 't'.repeat(32);
type Account = { type: 'Organization' | 'User'; permissions?: Record<string, string>; asUser?: string; own?: boolean };

function studio({ type, permissions = {}, asUser, own = true }: Account) {
  const installations: GitHubRequest = async <T>() => ({
    data: [{ id: 1, account: { login: 'Studio', type }, permissions }] as T,
  });
  const request: GitHubRequest = async <T>() => {
    if (asUser === 'expired') throw new GitHubRequestError('github request failed', 401);
    return { data: { login: asUser } as T };
  };
  const context = contextWith(request);
  return {
    ...context,
    app: {
      ...context.app,
      forOwner: async () => ({ accountType: type, request }),
      administers: installationLookups(installations).administers,
    },
    ...(own ? { ownRepositories: { ...(asUser ? { asUser: request } : {}) } as OwnRepositories } : {}),
  };
}
const administers = { type: 'Organization', permissions: { administration: 'write' } } as const;

it('knows whether the studio can make a repository on an account (#5161)', async () => {
  const may = (account: Account) => mayCreateRepository('studio', studio(account));
  expect(await may(administers)).toBe(true);
  expect(await may({ type: 'Organization', permissions: { administration: 'read' } })).toBe(false);
  expect(await may({ type: 'Organization' })).toBe(false);
  expect(await may({ type: 'User', asUser: 'studio' })).toBe(true);
  expect(await may({ type: 'User', asUser: 'somebody-else' })).toBe(false);
  expect(await may({ type: 'User', asUser: 'expired' })).toBe(false);
  expect(await may({ type: 'User' })).toBe(false);
  expect(await may({ ...administers, own: false })).toBe(false);
});

it('tells only the API', async () => {
  const { repos, ...operations } = studio(administers);
  const remoteAddress = () => '127.0.0.1';
  const app = createCommitApp({ serviceToken, operations, repos, audit: { async append() {} }, remoteAddress });
  const ask = (sha: string, token = serviceToken) =>
    app.request(`/internal/games/g_original/copies/studio/${sha}`, { headers: { authorization: `Bearer ${token}` } });
  const answer = await ask('a'.repeat(40));
  expect([answer.status, await answer.json()]).toEqual([200, { place: true }]);
  expect((await ask('a'.repeat(40), 'x'.repeat(32))).status).toBe(401);
  expect((await ask('main')).status).toBe(400);
});
