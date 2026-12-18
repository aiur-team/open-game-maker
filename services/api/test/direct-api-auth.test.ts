import { afterEach, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { publicFetch } from '../src/app/public-fetch.js';
import { loadAuthEnv } from '../src/auth/env.js';
import authRoutes, { setup as setupAuth } from '../src/auth/routes.js';
import { makeDeps } from './helpers.js';
import { SESSION_COOKIE, cookiePair } from './auth-helpers.js';

const appOrigin = 'https://app.example.test';
const apiOrigin = 'https://api.example.test';
const previewOrigin = 'https://preview.example.invalid';
const cookieDomain = '.example.test';

afterEach(() => {
  vi.unstubAllEnvs();
});

function directApp() {
  vi.stubEnv('OGM_APP_ORIGIN', appOrigin);
  vi.stubEnv('OGM_PUBLIC_API_ORIGIN', apiOrigin);
  vi.stubEnv('OGM_AUTH_COOKIE_DOMAIN', cookieDomain);
  vi.stubEnv('OGM_PREVIEW_ORIGINS', previewOrigin);
  const deps = makeDeps();
  deps.config.appOrigin = appOrigin;
  setupAuth(deps);
  const app = createApp(deps).route('/auth', authRoutes);
  return { fetch: publicFetch(app.fetch, deps.config.internalToken), deps };
}

const corsHeaders = { origin: appOrigin, 'sec-fetch-site': 'same-site' };
const post = (url: string, data: object, headers: Record<string, string>) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data),
  });

function latestMail(deps: ReturnType<typeof makeDeps>) {
  return (deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid DESC LIMIT 1').get() as { text: string })
    .text;
}

async function magicLink(fixture: ReturnType<typeof directApp>, preview: boolean, email = 'kim@example.com') {
  const destination = preview ? previewOrigin : apiOrigin;
  const origin = preview ? previewOrigin : appOrigin;
  const callback = `${origin}/games`;
  const response = await fixture.fetch(
    post(
      `${destination}/auth/sign-in/magic-link`,
      { email, callbackURL: callback, newUserCallbackURL: callback },
      { origin, 'sec-fetch-site': preview ? 'same-origin' : 'same-site' },
    ),
  );
  expect(response.status).toBe(200);
  const link = new URL(latestMail(fixture.deps).match(/https:\/\/\S+/u)![0]);
  expect(link.origin).toBe(destination);
  expect(link.searchParams.get('callbackURL')).toBe(callback);
  return fixture.fetch(new Request(link));
}

it('sets and clears the same secure domain cookie through direct sign-in and sign-out', async () => {
  const fixture = directApp();
  const response = await magicLink(fixture, false);
  expect(response.headers.get('location')).toBe(`${appOrigin}/games`);
  const attributes = response.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE}=`));
  expect(attributes).toMatch(/; Domain=\.?example\.test;/u);
  expect(attributes).toMatch(/; HttpOnly\b/u);
  expect(attributes).toMatch(/; Secure\b/u);
  expect(attributes).toMatch(/; SameSite=Lax\b/iu);

  const cookie = cookiePair(response, SESSION_COOKIE)!;
  const session = new Request(`${apiOrigin}/auth/get-session`, { headers: { ...corsHeaders, cookie } });
  const signedIn = await fixture.fetch(session);
  expect(signedIn.headers.get('access-control-allow-origin')).toBe(appOrigin);
  expect(await signedIn.json()).toMatchObject({ user: { email: 'kim@example.com' } });

  const options = await fixture.fetch(
    new Request(`${apiOrigin}/auth/passkey/generate-register-options`, { headers: { ...corsHeaders, cookie } }),
  );
  expect(await options.json()).toMatchObject({ rp: { id: 'app.example.test' } });

  const signOut = await fixture.fetch(post(`${apiOrigin}/auth/sign-out`, {}, { ...corsHeaders, cookie }));
  expect(signOut.status).toBe(200);
  const expired = signOut.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE}=`));
  expect(expired).toMatch(/\bDomain=\.?example\.test\b/u);
  expect(expired).toMatch(/\bMax-Age=0\b/u);
  expect(await (await fixture.fetch(session)).json()).toBeNull();
});

it('keeps preview magic-link verification and its session cookie on the preview after direct mode is enabled', async () => {
  const fixture = directApp();
  const response = await magicLink(fixture, true);
  expect(response.headers.get('location')).toBe(`${previewOrigin}/games`);
  const attributes = response.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE}=`));
  expect(attributes).toBeDefined();
  expect(attributes).not.toMatch(/\bDomain=/iu);
  const cookie = cookiePair(response, SESSION_COOKIE)!;
  const session = await fixture.fetch(new Request(`${previewOrigin}/auth/get-session`, { headers: { cookie } }));
  expect(await session.json()).toMatchObject({ user: { email: 'kim@example.com' } });
});

it('refuses Account passkey registration after the browser switches accounts', async () => {
  const fixture = directApp();
  const firstCookie = cookiePair(await magicLink(fixture, false), SESSION_COOKIE)!;
  const secondCookie = cookiePair(await magicLink(fixture, false, 'sam@example.com'), SESSION_COOKIE)!;
  const firstSession = await fixture.fetch(
    new Request(`${apiOrigin}/auth/get-session`, { headers: { ...corsHeaders, cookie: firstCookie } }),
  );
  const { user } = (await firstSession.json()) as { user: { id: string } };
  const verify = (cookie: string) =>
    fixture.fetch(
      post(
        `${apiOrigin}/auth/passkey/verify-registration`,
        { response: {} },
        { ...corsHeaders, cookie, 'x-ogm-expected-user-id': user.id },
      ),
    );

  const options = (cookie: string) =>
    fixture.fetch(
      new Request(`${apiOrigin}/auth/passkey/generate-register-options?context=${encodeURIComponent(user.id)}`, {
        headers: { ...corsHeaders, cookie },
      }),
    );
  // Refused before the browser creates a credential the server would never store.
  const switchedOptions = await options(secondCookie);
  expect(switchedOptions.status).toBe(409);
  expect(await switchedOptions.json()).toMatchObject({ code: 'ACCOUNT_CHANGED' });
  expect((await options(firstCookie)).status).toBe(200);

  const switched = await verify(secondCookie);
  expect(switched.status).toBe(409);
  expect(await switched.json()).toMatchObject({ code: 'ACCOUNT_CHANGED' });

  const sameAccount = await verify(firstCookie);
  expect(sameAccount.status).toBe(400);
  expect(await sameAccount.json()).toMatchObject({ code: 'CHALLENGE_NOT_FOUND' });
});

it('requires a direct origin and cookie domain together and rejects unrelated hosts', () => {
  const env = {
    OGM_APP_ORIGIN: appOrigin,
    OGM_SESSION_SECRET: 'test-session-secret-for-direct-api',
    OGM_WS_TOKEN_SECRET: 'test-websocket-secret-for-direct-api',
    OGM_PUBLIC_API_ORIGIN: apiOrigin,
  };
  expect(() => loadAuthEnv(env)).toThrow('OGM_AUTH_COOKIE_DOMAIN');
  expect(() => loadAuthEnv({ ...env, OGM_AUTH_COOKIE_DOMAIN: '.different.test' })).toThrow('OGM_AUTH_COOKIE_DOMAIN');
  expect(() =>
    loadAuthEnv({ ...env, OGM_PUBLIC_API_ORIGIN: `${apiOrigin}/path`, OGM_AUTH_COOKIE_DOMAIN: cookieDomain }),
  ).toThrow('OGM_PUBLIC_API_ORIGIN');
  expect(loadAuthEnv({ ...env, OGM_AUTH_COOKIE_DOMAIN: cookieDomain }).publicApi).toEqual({
    origin: apiOrigin,
    domain: cookieDomain,
  });
});
