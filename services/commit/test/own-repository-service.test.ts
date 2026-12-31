import { expect, it, vi } from 'vitest';

import type { AuditWriter } from '../src/audit.js';
import { GitHubRequestError, NAME_TAKEN, withSafeGitHubRequests } from '../src/github-request.js';
import { createCommitApp } from '../src/server.js';
import type { GitHubRequest } from '../src/types.js';
import { contextWith, fakeRequest } from './helpers.js';

it('audits the repository a create made for its game, not the one the game had before', async () => {
  const { repos, ...operations } = contextWith(fakeRequest(() => ({})).request);
  const append = vi.fn<AuditWriter['append']>(async () => undefined);
  const serviceToken = 't'.repeat(32);
  const app = createCommitApp({
    serviceToken,
    operations,
    repos,
    audit: { append },
    remoteAddress: () => '127.0.0.1',
    execute: async () => ({ ok: true, sha: 'a'.repeat(40), repository: { owner: 'studio', name: 'lantern' } }),
  });
  const response = await app.request('/internal/commit', {
    method: 'POST',
    headers: { authorization: `Bearer ${serviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'create_game',
      gameId: 'g_1',
      slug: 'lantern',
      templateRef: 'game-2d@1',
      visibility: 'private',
      ownRepository: true,
    }),
  });
  expect(response.status).toBe(200);
  expect(append).toHaveBeenCalledWith(expect.objectContaining({ op: 'create_game', repo: 'studio/lantern' }));
});

it('tells a taken repository name from any other refused create, without echoing GitHub', async () => {
  const refusal = (detail: string) => {
    const message = `Repository creation failed.: {"field":"name","message":"${detail}"}`;
    const error = Object.assign(new Error(message), { status: 422, response: { headers: {} } });
    return withSafeGitHubRequests(vi.fn<GitHubRequest>().mockRejectedValue(error))('POST /user/repos');
  };
  await expect(refusal('name already exists on this account')).rejects.toEqual(new GitHubRequestError(NAME_TAKEN, 422));
  await expect(refusal('private repositories are not allowed')).rejects.toThrow('github request failed');
});
