import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_ORIGIN, cookiePair, requestMagicLink, SESSION_COOKIE, signIn } from './auth-helpers.js';
import { makeApp, makeDeps } from './helpers.js';
import { hasAgentProof } from '../src/auth/agent-proof.js';
import { createAuth } from '../src/auth/auth.js';
import { loadAuthEnv } from '../src/auth/env.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const PREVIEW = 'https://preview.test.example:8444';
type Made = Awaited<ReturnType<typeof makeApp>>;

const mails = (deps: Made['deps']) =>
  deps.sqlite.prepare('SELECT * FROM mail_outbox ORDER BY rowid').all() as { to: string; text: string }[];
const codeIn = (text: string) => /enter this code on the sign-in screen: (\d{6})\n/.exec(text)![1];

function enterCode(app: Made['app'], email: string, otp: string, origin = APP_ORIGIN, headers = {}) {
  return app.request('/auth/sign-in/email-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...headers },
    body: JSON.stringify({ email, otp }),
  });
}

async function setup(email = 'kim@example.com') {
  vi.stubEnv('OGM_ALLOWED_EMAILS', 'kim@example.com');
  vi.stubEnv('OGM_PREVIEW_ORIGINS', PREVIEW);
  const made = await makeApp();
  await requestMagicLink(made.app, email);
  return made;
}

const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

describe('emailed sign-in code', () => {
  it('signs in from the app and from a preview, once, and counts as mailbox proof', async () => {
    for (const origin of [APP_ORIGIN, PREVIEW]) {
      const { app, deps } = await setup();
      const code = codeIn(mails(deps)[0].text);
      const response = await enterCode(app, 'Kim@example.com', code, origin);
      expect(response.status).toBe(200);
      const session = cookiePair(response, SESSION_COOKIE)!;
      const current = (await (await app.request('/auth/get-session', { headers: { cookie: session } })).json()) as {
        session: { id: string; userId: string };
      };
      expect(hasAgentProof(deps.db, current.session.id, current.session.userId)).toBe(true);
      expect((await enterCode(app, 'kim@example.com', code, origin)).status).toBe(400);
    }
  });

  it('is stored hashed and expires with the link, after 15 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { app, deps } = await setup();
    const code = codeIn(mails(deps)[0].text);
    const rows = deps.sqlite.prepare('SELECT value FROM verification').all() as { value: string }[];
    expect(rows.some(({ value }) => value.startsWith(code))).toBe(false);
    vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1000);
    expect((await enterCode(app, 'kim@example.com', code)).status).toBe(400);
  });

  it('is burnt after three wrong guesses', async () => {
    const { app, deps } = await setup();
    const code = codeIn(mails(deps)[0].text);
    for (let i = 0; i < 3; i++) expect((await enterCode(app, 'kim@example.com', wrong(code))).status).toBe(400);
    expect((await enterCode(app, 'kim@example.com', code)).status).toBe(403);
  });

  it('is never sent to, and never admits, an address off the allow list', async () => {
    const { app, deps } = await setup('eve@example.com');
    expect(mails(deps)).toEqual([]);
    expect((await enterCode(app, 'eve@example.com', '123456')).status).toBe(400);
  });

  it('shares the magic-link send limit of ten an hour per email', async () => {
    const { app, deps } = await setup();
    for (let i = 0; i < 9; i++) expect((await requestMagicLink(app, 'kim@example.com')).status).toBe(200);
    expect((await requestMagicLink(app, 'kim@example.com')).status).toBe(429);
    expect(mails(deps)).toHaveLength(10);
    expect(codeIn(mails(deps)[9].text)).toMatch(/^\d{6}$/);
  });

  it('lets one client try ten codes an hour', async () => {
    const { app } = await setup();
    for (let i = 0; i < 10; i++) expect((await enterCode(app, 'kim@example.com', 'nope')).status).not.toBe(429);
    expect((await enterCode(app, 'kim@example.com', 'nope')).status).toBe(429);
  });

  it('keeps the plugin routes that would send or check a code past those limits closed', async () => {
    const { app, deps } = await setup();
    for (const path of [
      '/auth/email-otp/send-verification-otp',
      '/auth/email-otp/check-verification-otp',
      '/auth/email-otp/request-password-reset',
      '/auth/forget-password/email-otp',
    ]) {
      const response = await app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
        body: JSON.stringify({ email: 'kim@example.com', type: 'sign-in', otp: '123456' }),
      });
      expect(response.status, path).toBe(404);
    }
    expect(mails(deps)).toHaveLength(1);
  });

  it('leaves no usable code behind when the email cannot be sent', async () => {
    const deps = makeDeps();
    const auth = createAuth({
      db: deps.db,
      env: loadAuthEnv(),
      isAllowed: () => true,
      log: deps.log,
      mail: {
        send: async () => {
          throw new Error('smtp down');
        },
      },
    });
    await auth.handler(
      new Request('http://127.0.0.1/auth/sign-in/magic-link', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
        body: JSON.stringify({ email: 'Kim@example.com' }),
      }),
    );
    expect(deps.sqlite.prepare('SELECT * FROM verification').all()).toEqual([]);
  });
});

describe('a sign-in email that fails beside one that was delivered', () => {
  it('leaves the delivered code usable', async () => {
    const deps = makeDeps();
    const sent: string[] = [];
    let down = false;
    const auth = createAuth({
      db: deps.db,
      env: loadAuthEnv(),
      isAllowed: () => true,
      log: deps.log,
      mail: {
        send: async ({ text }) => {
          if (down) throw new Error('smtp down');
          sent.push(text);
          return { id: 'm' };
        },
      },
    });
    const post = (path: string, body: object) =>
      auth.handler(
        new Request(`http://127.0.0.1/auth${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
          body: JSON.stringify(body),
        }),
      );
    await post('/sign-in/magic-link', { email: 'kim@example.com' });
    down = true;
    await post('/sign-in/magic-link', { email: 'kim@example.com' });

    const response = await post('/sign-in/email-otp', { email: 'kim@example.com', otp: codeIn(sent[0]) });
    expect(response.status).toBe(200);
  });
});

describe('passkeys on a preview', () => {
  it('accepts the app and its HTTPS previews as passkey origins under the app relying party', async () => {
    vi.stubEnv('OGM_PREVIEW_ORIGINS', `${PREVIEW} http://plain.test.example`);
    const deps = makeDeps();
    const auth = createAuth({
      db: deps.db,
      env: loadAuthEnv(),
      isAllowed: () => true,
      log: deps.log,
      mail: { send: async () => ({ id: 'm' }) },
    });
    const context = (await auth.$context) as unknown as {
      options: { plugins: { id: string; options?: { rpID: string; origin: string[] } }[] };
    };
    const options = context.options.plugins.find(({ id }) => id === 'passkey')!.options!;
    expect(options.rpID).toBe(new URL(APP_ORIGIN).hostname);
    expect(options.origin).toEqual([APP_ORIGIN, PREVIEW]);
  });
});

describe('emailed sign-in code and QA accounts', () => {
  it('never signs a QA account in with a code, which only the host may mint', async () => {
    const { app, deps } = await setup();
    const code = codeIn(mails(deps)[0].text);
    deps.sqlite.prepare('INSERT INTO qa_users (email) VALUES (?)').run('kim@example.com');
    expect((await enterCode(app, 'kim@example.com', code)).status).toBe(403);
  });
});

it('confirms the current account inline and never signs in another account with that request', async () => {
  vi.stubEnv('OGM_ALLOWED_EMAILS', 'kim@example.com,sam@example.com');
  const { app, deps } = await makeApp();
  const kim = await signIn(app, () => mails(deps), 'kim@example.com');
  const sam = await signIn(app, () => mails(deps), 'sam@example.com');
  const current = await (await app.request('/auth/get-session', { headers: { cookie: kim.session } })).json();
  deps.sqlite.prepare('DELETE FROM verification WHERE identifier = ?').run(`ogm-agent-session:${current.session.id}`);
  const headers = { cookie: kim.session, 'x-ogm-expected-user-id': current.user.id };

  expect((await requestMagicLink(app, 'kim@example.com', { ...headers, cookie: sam.session })).status).toBe(409);
  expect((await requestMagicLink(app, 'sam@example.com', headers)).status).toBe(409);
  expect(mails(deps)).toHaveLength(2);
  expect((await requestMagicLink(app, 'kim@example.com', headers)).status).toBe(200);
  const confirmationMail = mails(deps).at(-1)!.text;
  expect(confirmationMail).not.toMatch(/https?:\/\//);
  const code = /confirm your sign-in: (\d{6})\b/.exec(confirmationMail)![1];
  const switched = await enterCode(app, 'kim@example.com', code, APP_ORIGIN, { ...headers, cookie: sam.session });
  expect(switched.status).toBe(409);
  expect(cookiePair(switched, SESSION_COOKIE)).toBeUndefined();
  expect((await enterCode(app, 'sam@example.com', code, APP_ORIGIN, headers)).status).toBe(409);

  const confirmed = await enterCode(app, 'kim@example.com', code, APP_ORIGIN, headers);
  expect(confirmed.status).toBe(200);
  expect(await confirmed.json()).toEqual({ user: expect.objectContaining({ id: current.user.id }), confirmed: true });
  expect(confirmed.headers.get('set-cookie')).toBeNull();
  expect(confirmed.headers.get('set-auth-token')).toBeNull();
  const fresh = await (await app.request('/auth/get-session', { headers })).json();
  expect(fresh.user.id).toBe(current.user.id);
  expect(fresh.session.id).toBe(current.session.id);
  expect(hasAgentProof(deps.db, current.session.id, current.user.id)).toBe(true);
  expect(deps.sqlite.prepare('SELECT id FROM session WHERE user_id = ?').all(current.user.id)).toEqual([
    { id: current.session.id },
  ]);
});
