import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_ORIGIN, cookiePair, signIn } from './auth-helpers.js';
import { makeApp } from './helpers.js';
import { hasAgentProof } from '../src/auth/agent-proof.js';

afterEach(() => vi.unstubAllEnvs());

// Kevin signs in on the tailnet preview (#3400). Safari refuses a passkey request whose rpId is another host, so a
// preview must be its own relying party: options name the preview host and verification expects the preview origin.
const PREVIEW = 'https://preview.test.example:8444';
const PREVIEW_HOST = 'preview.test.example';
const CHALLENGE_COOKIE = '__Secure-better-auth.better-auth-passkey';

type Made = Awaited<ReturnType<typeof makeApp>>;
const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

// Just enough CBOR for a "none" attestation: maps, text, bytes and small integers.
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24
      ? Buffer.from([(major << 5) | n])
      : n < 256
        ? Buffer.from([(major << 5) | 24, n])
        : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  const entries = value instanceof Map ? [...value] : Object.entries(value as object);
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

/** A software passkey: what a browser authenticator returns for `rpId` when the page is at `origin`. */
function softwarePasskey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16);
  const clientData = (type: string, challenge: string, origin: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const authData = (rpId: string, flags: number, attested?: Buffer) =>
    Buffer.concat([
      createHash('sha256').update(rpId).digest(),
      Buffer.from([flags, 0, 0, 0, 0]),
      attested ?? Buffer.alloc(0),
    ]);
  return {
    register(rpId: string, challenge: string, origin: string) {
      const cose = new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, 'base64url')],
        [-3, Buffer.from(jwk.y!, 'base64url')],
      ]);
      const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, cbor(cose)]);
      const attestationObject = cbor({ fmt: 'none', attStmt: {}, authData: authData(rpId, 0x45, attested) });
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(clientData('webauthn.create', challenge, origin)),
          attestationObject: b64u(attestationObject),
          transports: ['internal'],
        },
      };
    },
    authenticate(rpId: string, challenge: string, origin: string) {
      const data = authData(rpId, 0x05);
      const client = clientData('webauthn.get', challenge, origin);
      const signature = sign('sha256', Buffer.concat([data, createHash('sha256').update(client).digest()]), privateKey);
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        clientExtensionResults: {},
        response: { clientDataJSON: b64u(client), authenticatorData: b64u(data), signature: b64u(signature) },
      };
    },
  };
}

// The preview proxy forwards same-origin GETs with no Origin header, naming its host in X-Forwarded-Host.
const fromPreview = { 'x-forwarded-host': `${PREVIEW_HOST}:8444` };

async function options(app: Made['app'], path: string, headers: Record<string, string>) {
  const response = await app.request(`/auth/passkey/${path}`, { headers });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { challenge: string; rpId?: string; rp?: { id: string } };
  return { challenge: body.challenge, rpId: body.rpId ?? body.rp!.id, cookie: cookiePair(response, CHALLENGE_COOKIE)! };
}

function verify(app: Made['app'], path: string, origin: string, cookie: string, response: unknown, extra = {}) {
  return app.request(`/auth/passkey/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, cookie, ...extra },
    body: JSON.stringify({ response }),
  });
}

async function setup() {
  vi.stubEnv('OGM_ALLOWED_EMAILS', 'kim@example.com,sam@example.com');
  vi.stubEnv('OGM_PREVIEW_ORIGINS', PREVIEW);
  const made = await makeApp();
  const outbox = () =>
    made.deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
  const { session } = await signIn(made.app, outbox, 'kim@example.com');
  const me = (await (await made.app.request('/auth/get-session', { headers: { cookie: session } })).json()) as {
    user: { id: string };
  };
  return { ...made, session, userId: me.user.id };
}

async function registerPreviewKey() {
  const { app, deps, session, userId } = await setup();
  const key = softwarePasskey();

  const reg = await options(app, `generate-register-options?context=${userId}`, { ...fromPreview, cookie: session });
  expect(reg.rpId).toBe(PREVIEW_HOST);
  const added = await verify(
    app,
    'verify-registration',
    PREVIEW,
    `${session}; ${reg.cookie}`,
    key.register(reg.rpId, reg.challenge, PREVIEW),
    { 'x-ogm-expected-user-id': userId },
  );
  expect(added.status).toBe(200);
  return { app, deps, session, userId, key };
}

describe('passkeys on a preview', () => {
  it('names the preview as the relying party on the preview and the app everywhere else', async () => {
    const { app } = await setup();
    expect((await options(app, 'generate-authenticate-options', fromPreview)).rpId).toBe(PREVIEW_HOST);
    expect((await options(app, 'generate-authenticate-options', { origin: PREVIEW })).rpId).toBe(PREVIEW_HOST);
    const appHost = new URL(APP_ORIGIN).hostname;
    expect((await options(app, 'generate-authenticate-options', {})).rpId).toBe(appHost);
    expect((await options(app, 'generate-authenticate-options', { origin: APP_ORIGIN })).rpId).toBe(appHost);
    // An unlisted host gets the app's relying party, which its browser refuses.
    const other = { 'x-forwarded-host': 'evil.test.example' };
    expect((await options(app, 'generate-authenticate-options', other)).rpId).toBe(appHost);
  });

  it('adds a passkey on the preview and signs in with it there, but not on the app', async () => {
    const { app, deps, userId, key } = await registerPreviewKey();

    const auth = await options(app, 'generate-authenticate-options', fromPreview);
    const signedIn = await verify(
      app,
      'verify-authentication',
      PREVIEW,
      auth.cookie,
      key.authenticate(auth.rpId, auth.challenge, PREVIEW),
    );
    expect(signedIn.status).toBe(200);
    expect(cookiePair(signedIn, '__Secure-better-auth.session_token')).toBeDefined();
    const proven = await signedIn.json();
    expect(hasAgentProof(deps.db, proven.session.id, userId)).toBe(true);

    // Prod keeps its own relying party: the preview's passkey is no way in there.
    const prod = await options(app, 'generate-authenticate-options', {});
    const refused = await verify(
      app,
      'verify-authentication',
      APP_ORIGIN,
      prod.cookie,
      key.authenticate(PREVIEW_HOST, prod.challenge, APP_ORIGIN),
    );
    expect(refused.status).not.toBe(200);
  });
});

it('confirms a passkey in place only for the account in the active session', async () => {
  const { app, deps, session, userId, key } = await registerPreviewKey();
  // A chat confirmation also accepts a passkey for the currently signed-in account.
  const expected = { 'x-ogm-expected-user-id': userId };
  const original = await (await app.request('/auth/get-session', { headers: { cookie: session } })).json();
  deps.sqlite.prepare('DELETE FROM verification WHERE identifier = ?').run(`ogm-agent-session:${original.session.id}`);
  const inline = await options(app, 'generate-authenticate-options', {
    ...fromPreview,
    ...expected,
    cookie: session,
  });
  const confirmed = await verify(
    app,
    'verify-authentication',
    PREVIEW,
    `${session}; ${inline.cookie}`,
    key.authenticate(inline.rpId, inline.challenge, PREVIEW),
    expected,
  );
  expect(confirmed.status).toBe(200);
  expect(await confirmed.json()).toEqual({ user: expect.objectContaining({ id: userId }), confirmed: true });
  expect(confirmed.headers.get('set-cookie')).toBeNull();
  expect(confirmed.headers.get('set-auth-token')).toBeNull();
  expect(hasAgentProof(deps.db, original.session.id, userId)).toBe(true);
  expect((await (await app.request('/auth/get-session', { headers: { cookie: session } })).json()).session.id).toBe(
    original.session.id,
  );
  expect(deps.sqlite.prepare('SELECT count(*) FROM session WHERE user_id = ?').pluck().get(userId)).toBe(1);

  // Even a valid passkey cannot complete a different account's pending confirmation.
  const mail = () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
  const sam = await signIn(app, mail, 'sam@example.com');
  const samUser = await (await app.request('/auth/get-session', { headers: { cookie: sam.session } })).json();
  const samExpected = { 'x-ogm-expected-user-id': samUser.user.id };
  const mismatch = await options(app, 'generate-authenticate-options', {
    ...fromPreview,
    ...samExpected,
    cookie: sam.session,
  });
  const denied = await verify(
    app,
    'verify-authentication',
    PREVIEW,
    `${sam.session}; ${mismatch.cookie}`,
    key.authenticate(mismatch.rpId, mismatch.challenge, PREVIEW),
    samExpected,
  );
  expect(denied.status).toBe(409);
  expect(cookiePair(denied, '__Secure-better-auth.session_token')).toBeUndefined();
});
