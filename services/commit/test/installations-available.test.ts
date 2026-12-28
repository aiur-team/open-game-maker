import { expect, it, vi } from 'vitest';

import { createCommitApp } from '../src/server.js';
import { contextWith, fakeRequest } from './helpers.js';

const serviceToken = 't'.repeat(32);

it('says whether an account can be connected on this host at all (#3876)', async () => {
  const installationLogin = vi.fn(async () => 'octocat');
  const ask = (canProveOwnership: boolean, token = serviceToken) => {
    const { repos, ...operations } = contextWith(fakeRequest(() => ({})).request);
    return createCommitApp({
      serviceToken,
      operations,
      repos,
      audit: { async append() {} },
      installations: { installationLogin, installationLoginForUser: async () => null, canProveOwnership },
      remoteAddress: () => '127.0.0.1',
    }).request('/internal/installations/ownership', { headers: { authorization: `Bearer ${token}` } });
  };

  expect(await (await ask(false)).json()).toEqual({ available: false });
  expect(await (await ask(true)).json()).toEqual({ available: true });
  expect((await ask(true, 'x'.repeat(32))).status).toBe(401);
  expect(installationLogin).not.toHaveBeenCalled();
});
