import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

it('says when this host cannot connect any GitHub account, but not during an outage (#3876)', async () => {
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u-creator',
      displayName: 'Creator',
      email: 'creator@example.com',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  let available: () => Promise<boolean> = async () => false;
  deps.registry.githubInstallations = {
    loginFor: async () => null,
    revalidate: async () => null,
    available: () => available(),
  };
  const { app } = await makeApp(deps);
  const status = async () => (await app.request('/api/v1/github/connection', { headers: asUser('u-creator') })).json();

  expect(await status()).toEqual({ connected: false, available: false });
  available = async () => true;
  expect(await status()).toEqual({ connected: false });
  available = async () => {
    throw new Error('down');
  };
  expect(await status()).toEqual({ connected: false });
});
