import { afterEach, expect, it, vi } from 'vitest';

// Better Auth turns its own sign-in limit on only in production, and reads that while it loads.
vi.hoisted(() => vi.stubEnv('NODE_ENV', 'production'));

import { APP_ORIGIN } from './auth-helpers.js';
import { makeApp } from './helpers.js';

afterEach(() => vi.unstubAllEnvs());

// Between the app's proxy and this API, a host can add its own address to x-forwarded-for. Better Auth then finds no
// client in it and counts all players as one: a few sign-ins in a minute would lock everyone else out (#3644).
it('limits sign-ins per player address, also behind a chain of proxies', async () => {
  const { app } = await makeApp();
  const signIn = async (address: string) => {
    const response = await app.request(`${APP_ORIGIN}/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: APP_ORIGIN,
        'x-nf-client-connection-ip': address,
        'x-forwarded-for': `${address}, 198.51.100.1`,
      },
      body: JSON.stringify({ email: 'kim@example.com', callbackURL: '/all' }),
    });
    return response.status;
  };
  const statuses = [];
  for (let attempt = 0; attempt < 6; attempt += 1) statuses.push(await signIn('203.0.113.7'));
  expect(statuses.at(0)).toBe(200);
  expect(statuses.at(-1)).toBe(429);
  expect(await signIn('203.0.113.8')).toBe(200);
});
