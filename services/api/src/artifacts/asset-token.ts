import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { Context } from 'hono';
import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { artifactEpoch } from './session-grants.js';

// The public app proxies /api and /auth through Netlify but reads asset bytes from a separate origin on another site,
// where its session cookie never arrives (#3305). Byte routes there authorize from a signed token instead: the frame
// binding the broker already sends, or an asset pass that media and blob URLs carry. Both name the user and a digest
// of the session, so signing out, a revoked session or an epoch bump still ends access.

const PASS_TTL_MS = 12 * 60 * 60 * 1000;
const ASSET_PATH = /^\/(?:blobs\/|api\/v1\/artifacts\/(?:bytes|live-bytes|preview-bytes|media)\/)/u;
const TOKEN = /^([A-Za-z0-9_-]{1,3072})\.([A-Za-z0-9_-]{43})$/u;

export const sign = (secret: string, label: string, value: string) =>
  createHmac('sha256', secret).update(label).update('\0').update(value).digest('base64url');
export const sessionDigest = (secret: string, sessionId: string) => sign(secret, 'frame-session-v1', sessionId);

/** A byte route reached directly on the configured asset origin, never through the app host's proxy. */
export function isAssetOriginRequest(config: AppDeps['config'], request: Request): boolean {
  if (!config.assetOrigin) return false;
  const url = new URL(request.url);
  return url.host === new URL(config.assetOrigin).host && ASSET_PATH.test(url.pathname);
}

/** Read a signed token's payload, or null when its signature does not match. */
export function readSigned(secret: string, label: string, token: string): Record<string, unknown> | null {
  const match = TOKEN.exec(token);
  if (!match) return null;
  const expected = Buffer.from(sign(secret, label, match[1]!));
  const actual = Buffer.from(match[2]!);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(match[1]!, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function claims(c: Context<ApiBindings>, secret: string): { user: string; session: string } | null {
  const binding = c.req.header('x-ogm-frame-binding');
  if (binding) {
    // The binding's own scope, expiry and epochs are checked by the byte route; here it only names the session.
    const entry = readSigned(secret, 'frame-binding-v1', binding);
    return typeof entry?.user === 'string' && typeof entry.session === 'string'
      ? { user: entry.user, session: entry.session }
      : null;
  }
  const pass = readSigned(secret, 'asset-pass-v1', c.req.query('ogm_pass') ?? '');
  if (
    !pass ||
    typeof pass.user !== 'string' ||
    typeof pass.session !== 'string' ||
    typeof pass.expires !== 'number' ||
    pass.expires <= Date.now() ||
    pass.userEpoch !== artifactEpoch(c.get('deps').db, 'user', pass.user)
  )
    return null;
  return { user: pass.user, session: pass.session };
}

/**
 * Resolve an asset-origin request's principal from its token alone, never a cookie: a cookie the browser sends to this
 * host belongs to another app (the tailnet preview), not the player whose frame asked.
 */
export async function assetTokenPrincipal(
  c: Context<ApiBindings>,
  resolve: (headers: Headers) => Promise<Principal | null>,
): Promise<{ principal: Principal; sessionId: string; headers: Headers } | null> {
  const deps = c.get('deps');
  const secret = deps.config.artifactProofSecret;
  if (!secret) return null;
  const named = claims(c, secret);
  if (!named) return null;
  const sessions = deps.db
    .select({ id: schema.session.id, token: schema.session.token })
    .from(schema.session)
    .where(and(eq(schema.session.userId, named.user), gt(schema.session.expiresAt, new Date())))
    .all();
  const session = sessions.find((row) => {
    const expected = Buffer.from(sessionDigest(secret, row.id));
    const actual = Buffer.from(named.session);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  });
  if (!session) return null;
  const headers = new Headers({ authorization: `Bearer ${session.token}` });
  const principal = await resolve(headers);
  return principal?.kind === 'user' && principal.userId === named.user
    ? { principal, sessionId: session.id, headers }
    : null;
}

/** The credentials a byte route re-checks its session with: the token's session on the asset origin, else the cookie. */
export function sessionHeaders(c: Context<ApiBindings>): Headers {
  return c.get('assetSessionHeaders') ?? c.req.raw.headers;
}

/** Issue the signed-in session's asset pass, read through the same-site /api proxy. */
export function issueAssetPass(c: Context<ApiBindings>): Response | Promise<Response> {
  const deps = c.get('deps');
  const principal = c.get('principal');
  const sessionId = c.get('sessionId');
  const secret = deps.config.artifactProofSecret;
  if (principal.kind !== 'user' || !sessionId || !secret || !deps.config.assetOrigin) return c.notFound();
  const now = Date.now();
  const encoded = Buffer.from(
    JSON.stringify({
      user: principal.userId,
      session: sessionDigest(secret, sessionId),
      userEpoch: artifactEpoch(deps.db, 'user', principal.userId),
      expires: now + PASS_TTL_MS,
    }),
  ).toString('base64url');
  return c.json(
    {
      pass: `${encoded}.${sign(secret, 'asset-pass-v1', encoded)}`,
      userId: principal.userId,
      refreshInMs: PASS_TTL_MS / 2,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}
